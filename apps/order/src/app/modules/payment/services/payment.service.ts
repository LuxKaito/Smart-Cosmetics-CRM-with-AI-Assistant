import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import {
  PaymentCancelByCustomerTcpRequest,
  PaymentCancelByCustomerTcpResponse,
  PaymentGetByOrderTcpRequest,
  PaymentGetByOrderTcpResponse,
  ResolveUnmatchedTransferTcpRequest,
  ResolveUnmatchedTransferTcpResponse,
  SepayTransferReceivedTcpRequest,
  SepayTransferReceivedTcpResponse,
  UnmatchedTransferListTcpRequest,
  UnmatchedTransferListTcpResponse,
} from '@common/interfaces/tcp/payment';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { SYSTEM_ACTOR } from '../../order/entities/order-status-history.entity';
import { Order } from '../../order/entities/order.entity';
import { OrderRepository } from '../../order/repositories/order.repository';
import { toPaymentReceipt } from '../../order/mappers/order.mapper';
import { OrderCancelService } from '../../order/services/order-cancel.service';
import { OrderEventPublisher } from '../../order/services/order-event.publisher';
import { checkPaymentCancel } from '../../order/utils/order-state.util';
import { BankTransfer } from '../entities/bank-transfer.entity';
import { Payment, PAYMENT_RECORD_STATUS } from '../entities/payment.entity';
import { toBankTransferDto, toPaymentInfoDto } from '../mappers/payment.mapper';
import { BankTransferRepository } from '../repositories/bank-transfer.repository';
import { PaymentRepository } from '../repositories/payment.repository';
import { checkResolveAction } from '../utils/reconcile.util';
import {
  decideTransfer,
  extractPaymentCode,
  parseSepayDate,
  toOrderCode,
  TransferDecision,
  transferTypeOf,
} from '../utils/transfer-matching.util';
import { SepayService } from './sepay.service';

/** Lý do ghi vào lịch sử đơn khi khách bấm "Huỷ thanh toán" ở trang QR. */
export const PAYMENT_CANCELLED_BY_CUSTOMER_REASON = 'Khách huỷ thanh toán chuyển khoản';

/** Kết quả áp một khoản tiền vào một thanh toán, trong transaction đang mở. */
interface AppliedTransfer {
  decision: TransferDecision;
  /** Đơn vừa chuyển sang "đã thanh toán": phát order-paid sau khi commit. */
  paidOrderId: string | null;
  paymentId: string | null;
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly paymentRepository: PaymentRepository,
    private readonly bankTransferRepository: BankTransferRepository,
    private readonly orderRepository: OrderRepository,
    private readonly sepayService: SepayService,
    private readonly eventPublisher: OrderEventPublisher,
    private readonly cancelService: OrderCancelService,
  ) {}

  /** Thông tin chuyển khoản của một đơn; đơn của người khác trả 404 như thể không tồn tại. */
  async getByOrder(request: PaymentGetByOrderTcpRequest): Promise<PaymentGetByOrderTcpResponse> {
    const order = await this.orderRepository.findByCode(request.orderCode);
    if (!order || order.customerCode !== request.customerCode)
      throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment) throw rpcError(ERROR_CODE.PAYMENT_NOT_FOUND, HttpStatus.NOT_FOUND);
    return toPaymentInfoDto(order, payment, this.sepayService.account, (amount, content) =>
      this.sepayService.qrUrl(amount, content),
    );
  }

  /**
   * Khách bấm "Huỷ thanh toán" ở trang QR: huỷ đơn chuyển khoản chưa nhận đồng nào bằng saga huỷ đơn có sẵn (trả hàng,
   * trả lượt voucher). Đơn của người khác: 404. Đơn đã huỷ (bấm lại, tác vụ hết hạn vừa huỷ): trả thông tin như thường.
   * Điều kiện "chưa nhận đồng nào" được saga kiểm lại SAU KHI khoá đơn và thanh toán, nên tiền về đúng lúc đó không bị
   * huỷ mất.
   */
  async cancelByCustomer(
    request: PaymentCancelByCustomerTcpRequest,
    processId?: string,
  ): Promise<PaymentCancelByCustomerTcpResponse> {
    const order = await this.orderRepository.findByCode(request.orderCode);
    if (!order || order.customerCode !== request.customerCode)
      throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    const payment = await this.paymentRepository.findByOrderId(order.id);

    const check = checkPaymentCancel(order, payment);
    if (check === 'PAYMENT_CANNOT_BE_CANCELLED') {
      throw rpcError(ERROR_CODE.PAYMENT_CANNOT_BE_CANCELLED, HttpStatus.CONFLICT, {
        orderStatus: order.orderStatus,
        paidAmount: payment?.paidAmount ?? 0,
      });
    }
    if (check === null) {
      try {
        await this.cancelService.cancel(
          {
            orderCode: order.orderCode,
            actor: 'CUSTOMER',
            actorId: request.customerCode,
            ownerCustomerCode: request.customerCode,
            reason: PAYMENT_CANCELLED_BY_CUSTOMER_REASON,
            cause: 'CANCELLED',
            requireNothingPaid: true,
          },
          processId,
        );
      } catch (error) {
        // Thua một yêu cầu khác (lần bấm trước, tác vụ hết hạn) vừa huỷ xong: đơn đã huỷ thì coi như thành công.
        const current = await this.orderRepository.findByCode(order.orderCode);
        if (current?.orderStatus !== ORDER_STATUS.CANCELLED) throw error;
      }
    }
    return this.getByOrder(request);
  }

  /**
   * Ghi nhận một bản tin "có tiền vào" của SePay, trong MỘT transaction (mục 7.7): chèn bank_transfers (duy nhất theo
   * sepay_id), khoá đơn rồi khoá thanh toán, cộng tiền, đổi trạng thái đơn, ghi lịch sử. Mọi kết cục nghiệp vụ đều
   * trả về bình thường để BFF trả `{ success: true }`; chỉ lỗi hạ tầng (mất database) mới ném ra, khi đó SePay gửi lại.
   */
  async transferReceived(request: SepayTransferReceivedTcpRequest): Promise<SepayTransferReceivedTcpResponse> {
    const { transfer, raw } = request;
    // SePay thiếu transferType thì coi là tiền vào (cột transfer_type bắt buộc có giá trị).
    const transferType = transferTypeOf(transfer.transferType);
    // Mã thanh toán LB… (in trên QR) dùng để tìm bản ghi thanh toán; mã đơn DH… chỉ để trả về và ghi log.
    const paymentCode = extractPaymentCode(transfer.code, transfer.content);
    const orderCode = paymentCode ? toOrderCode(paymentCode) : null;

    const result = await runInTransaction(this.dataSource, async (manager) => {
      const transferId = await this.bankTransferRepository.insertIfNew(
        {
          sepayId: String(transfer.id),
          gateway: transfer.gateway ?? null,
          accountNumber: transfer.accountNumber ?? null,
          content: transfer.content ?? null,
          code: transfer.code ?? null,
          transferType,
          transferAmount: Math.round(transfer.transferAmount),
          referenceCode: transfer.referenceCode ?? null,
          transactionDate: parseSepayDate(transfer.transactionDate),
          status: 'UNMATCHED',
          issue: null,
          raw,
        },
        manager,
      );
      if (!transferId) return null;

      const applied = await this.applyTransfer(
        {
          transferType,
          amount: Math.round(transfer.transferAmount),
          isReceivingAccount: this.sepayService.isReceivingAccount(transfer.accountNumber ?? transfer.subAccount),
        },
        paymentCode,
        manager,
      );
      await this.bankTransferRepository.update(
        transferId,
        {
          status: applied.decision.status,
          issue: applied.decision.issue,
          excessAmount: applied.decision.excessAmount,
          paymentId: applied.decision.apply ? applied.paymentId : null,
        },
        manager,
      );
      return applied;
    });

    if (!result) {
      this.logger.log(`Bản tin SePay ${transfer.id} đã nhận trước đó, bỏ qua`);
      return { duplicate: true, status: null, issue: null, orderCode };
    }
    this.logger.log(
      `SePay ${transfer.id}: ${transfer.transferAmount}đ, mã ${paymentCode ?? '-'} -> ${result.decision.status}${result.decision.issue ? ` (${result.decision.issue})` : ''}`,
    );
    await this.publishPaid(result.paidOrderId);
    return { duplicate: false, status: result.decision.status, issue: result.decision.issue, orderCode };
  }

  async getUnmatched(query: UnmatchedTransferListTcpRequest): Promise<UnmatchedTransferListTcpResponse> {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 20;
    const [rows, total] = await this.bankTransferRepository.findPage(query?.status ?? 'NEEDS_REVIEW', page, limit);
    return {
      items: rows.map(toBankTransferDto),
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /**
   * Quản trị viên xử lý một khoản chuyển CHƯA KHỚP (reconcile.util):
   * - MATCH: gắn khoản tiền vào một đơn đang chờ chuyển khoản (ví dụ khách ghi sai nội dung), nhận mã đơn DH… hoặc mã
   *   thanh toán LB…; áp đúng quy tắc như webhook.
   * - IGNORE: không liên quan tới bán hàng.
   * - REFUNDED: đã hoàn tiền tay (tiền về sau khi đơn huỷ, chuyển trùng, không rõ của ai).
   * Khoản đã ghi tiền vào đơn mà thiếu / thừa thì không có thao tác ở đây (409 INVALID_TRANSFER_ACTION): phần phải hoàn
   * được hoàn bằng nút "Đã hoàn tiền" ở chi tiết đơn, khoản vẫn MATCHED.
   */
  async resolve(request: ResolveUnmatchedTransferTcpRequest): Promise<ResolveUnmatchedTransferTcpResponse> {
    // Khoá chính là bigint: chuỗi không phải số mà đưa xuống PostgreSQL sẽ thành lỗi 500.
    if (!/^\d{1,18}$/.test(String(request.id)))
      throw rpcError(ERROR_CODE.BANK_TRANSFER_NOT_FOUND, HttpStatus.NOT_FOUND);
    const resolution = {
      resolvedBy: request.adminId,
      resolvedNote: request.note?.trim() || null,
      resolvedAt: new Date(),
    };

    const paidOrderId = await runInTransaction(this.dataSource, async (manager) => {
      const transfer = await this.bankTransferRepository.lockById(request.id, manager);
      if (!transfer) throw rpcError(ERROR_CODE.BANK_TRANSFER_NOT_FOUND, HttpStatus.NOT_FOUND);

      const rejected = checkResolveAction(transfer, request.action);
      if (rejected) {
        throw rpcError(ERROR_CODE[rejected], HttpStatus.CONFLICT, { status: transfer.status, issue: transfer.issue });
      }

      if (request.action === 'IGNORE') {
        await this.bankTransferRepository.update(transfer.id, { status: 'IGNORED', ...resolution }, manager);
        return null;
      }
      if (request.action === 'REFUNDED') {
        await this.bankTransferRepository.update(transfer.id, { status: 'RESOLVED', ...resolution }, manager);
        return null;
      }

      // MATCH: quản trị viên nhập mã đơn (DH…) hoặc mã thanh toán (LB…); đều quy về mã thanh toán.
      const paymentCode = extractPaymentCode(request.orderCode, null);
      if (!paymentCode)
        throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND, { orderCode: request.orderCode ?? null });
      const applied = await this.applyTransfer(
        {
          transferType: transfer.transferType === 'out' ? 'out' : 'in',
          amount: transfer.transferAmount,
          isReceivingAccount: true,
        },
        paymentCode,
        manager,
      );
      if (!applied.decision.apply) {
        throw rpcError(ERROR_CODE.ORDER_NOT_PAYABLE, HttpStatus.BAD_REQUEST, {
          orderCode: request.orderCode,
          issue: applied.decision.issue,
        });
      }
      await this.bankTransferRepository.update(
        transfer.id,
        {
          status: applied.decision.status,
          issue: applied.decision.issue,
          excessAmount: applied.decision.excessAmount,
          paymentId: applied.paymentId,
          ...resolution,
          // Gắn xong mà còn thiếu / thừa: khoản chưa xong việc (chờ khách chuyển nốt, hoặc hoàn phần thừa ở đơn).
          // `resolvedAt` của khoản MATCHED nghĩa là "đã hoàn cùng đơn", nên để trống tới lúc đó.
          ...(applied.decision.issue ? { resolvedAt: null } : {}),
        },
        manager,
      );
      return applied.paidOrderId;
    });

    await this.publishPaid(paidOrderId);
    const transfer = (await this.bankTransferRepository.findWithOrder(request.id)) as BankTransfer;
    return { transfer: toBankTransferDto(transfer) };
  }

  /**
   * Áp một khoản tiền vào thanh toán mang mã `paymentCode` (LB…). Tìm thanh toán không khoá để biết đơn nào, rồi khoá
   * ĐƠN trước, THANH TOÁN sau (cùng thứ tự với saga huỷ đơn), và quyết định trên dữ liệu đọc sau khi đã có khoá.
   */
  private async applyTransfer(
    transfer: { transferType: 'in' | 'out'; amount: number; isReceivingAccount: boolean },
    paymentCode: string | null,
    manager: EntityManager,
  ): Promise<AppliedTransfer> {
    const located = paymentCode ? await this.paymentRepository.findByTransferContent(paymentCode, manager) : null;
    const order = located ? await this.orderRepository.lockById(located.orderId, manager) : null;
    const payment = order ? await this.paymentRepository.lockByOrderId(order.id, manager) : null;

    const decision = decideTransfer(
      { ...transfer, hasOrderCode: paymentCode !== null },
      order && payment
        ? {
            orderStatus: order.orderStatus,
            method: payment.method,
            paymentStatus: payment.status,
            amount: payment.amount,
            paidAmount: payment.paidAmount,
          }
        : null,
    );
    if (!decision.apply || !order || !payment) return { decision, paidOrderId: null, paymentId: payment?.id ?? null };

    const now = new Date();
    if (!decision.apply.fullyPaid) {
      await this.paymentRepository.update(payment.id, { paidAmount: decision.apply.paidAmount }, manager);
      return { decision, paidOrderId: null, paymentId: payment.id };
    }

    await this.markPaid(order, payment, decision.apply.paidAmount, now, manager);
    return { decision, paidOrderId: order.id, paymentId: payment.id };
  }

  /**
   * Đủ tiền: thanh toán PAID, đơn sang "chờ xác nhận" (Hình 6.5), ghi lịch sử. Chuyển thừa thì bật cờ cần hoàn tiền của
   * đơn: phần thừa được hoàn bằng nút "Đã hoàn tiền" ở chi tiết đơn (khoản tiền vẫn MATCHED/OVERPAID).
   */
  private async markPaid(
    order: Order,
    payment: Payment,
    paidAmount: number,
    now: Date,
    manager: EntityManager,
  ): Promise<void> {
    await this.paymentRepository.update(
      payment.id,
      { paidAmount, status: PAYMENT_RECORD_STATUS.PAID, paidAt: now },
      manager,
    );
    const excess = Math.max(paidAmount - payment.amount, 0);
    await manager.update(
      Order,
      { id: order.id },
      {
        orderStatus: ORDER_STATUS.PENDING_CONFIRMATION,
        paymentStatus: PAYMENT_STATUS.PAID,
        paidAt: now,
        paymentFailureReason: null,
        ...(excess > 0 ? { refundRequired: true } : {}),
      },
    );
    await this.orderRepository.addHistory(
      order.id,
      ORDER_STATUS.PENDING_CONFIRMATION,
      SYSTEM_ACTOR,
      excess > 0
        ? `Đã nhận đủ tiền chuyển khoản, thừa ${excess.toLocaleString('vi-VN')}đ cần hoàn`
        : 'Đã nhận đủ tiền chuyển khoản',
      manager,
    );
    await this.bankTransferRepository.clearUnderpaidIssues(payment.id, manager);
  }

  /** Phát order-paid SAU KHI transaction đã commit, kèm mã thanh toán và mã tham chiếu ngân hàng (thư "đã nhận tiền"). */
  private async publishPaid(orderId: string | null): Promise<void> {
    if (!orderId) return;
    const order = await this.orderRepository.findById(orderId);
    if (!order) return;
    const payment = await this.paymentRepository.findByOrderId(order.id);
    const transfers = payment ? await this.bankTransferRepository.findByPaymentId(payment.id) : [];
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_PAID, order, {
      paymentReceipt: toPaymentReceipt(payment, transfers),
    });
  }
}
