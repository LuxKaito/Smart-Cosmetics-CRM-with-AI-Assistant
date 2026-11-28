import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import {
  REFUND_NOTE_MAX,
  REFUND_REFERENCE_MAX,
  REFUND_REFERENCE_MIN,
  STAFF_SETTABLE_STATUSES,
} from '@common/interfaces/gateway/order/order.dto';
import {
  OrderDetailTcpResponse,
  OrderStatusCountsTcpRequest,
  OrderStatusCountsTcpResponse,
  StaffOrderCancelTcpRequest,
  StaffOrderConfirmTcpRequest,
  StaffOrderDetailTcpResponse,
  StaffOrderListTcpRequest,
  StaffOrderListTcpResponse,
  StaffOrderMarkRefundedTcpRequest,
  StaffOrderUpdateStatusTcpRequest,
} from '@common/interfaces/tcp/order';
import { SagaOrchestrator } from '@common/saga-orchestration/saga-orchestrator';
import { SAGA_STATUS } from '@common/saga-orchestration/saga.types';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { vnDayRange } from '../../../common/vn-time.util';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import { BankTransferRepository } from '../../payment/repositories/bank-transfer.repository';
import { PaymentRepository } from '../../payment/repositories/payment.repository';
import { SagaRecoveryService } from '../../saga/services/saga-recovery.service';
import { Order } from '../entities/order.entity';
import { toOrderDto, toStaffOrderDto } from '../mappers/order.mapper';
import { OrderRepository } from '../repositories/order.repository';
import { OrderConfirmSaga } from '../sagas/order-confirm.saga';
import {
  checkMarkRefunded,
  checkTransition,
  paymentStatusAfterDelivery,
  refundHistoryReason,
} from '../utils/order-state.util';
import { OrderCancelService } from './order-cancel.service';
import { OrderEventPublisher } from './order-event.publisher';

/** Đơn hàng phía nhân viên: danh sách, chi tiết, xác nhận, chuyển trạng thái, từ chối và huỷ (mục 6.6, 6.8). */
@Injectable()
export class StaffOrderService implements OnModuleInit {
  private readonly logger = new Logger(StaffOrderService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orchestrator: SagaOrchestrator,
    private readonly confirmSaga: OrderConfirmSaga,
    private readonly sagaRecovery: SagaRecoveryService,
    private readonly orderRepository: OrderRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly bankTransferRepository: BankTransferRepository,
    private readonly cancelService: OrderCancelService,
    private readonly eventPublisher: OrderEventPublisher,
  ) {}

  onModuleInit(): void {
    this.sagaRecovery.register(this.confirmSaga.definition());
  }

  /** Số liệu `stats` chỉ theo bộ lọc ngày (như backend cũ), để các ô đếm không đổi khi nhân viên lọc trạng thái. */
  async getList(query: StaffOrderListTcpRequest): Promise<StaffOrderListTcpResponse> {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 10;
    const [[orders, total], stats] = await Promise.all([
      this.orderRepository.findStaffPage({ ...query, page, limit }),
      this.orderRepository.countByStatusGroup(vnDayRange(query?.dateFrom, query?.dateTo)),
    ]);
    return {
      items: orders.map((order) => toOrderDto(order)),
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      stats,
    };
  }

  /** Chi tiết đơn kèm lịch sử, thông tin hoàn tiền và khối thanh toán (mã LB…, đã nhận / còn thiếu, các khoản tiền). */
  async getOne(orderCode: string): Promise<StaffOrderDetailTcpResponse> {
    const order = await this.requireOrder(orderCode);
    const payment = await this.paymentRepository.findByOrderId(order.id);
    const transfers = payment ? await this.bankTransferRepository.findByPaymentId(payment.id) : [];
    return { order: toStaffOrderDto(order, true, { payment, transfers }) };
  }

  /**
   * Nhân viên (quyền payment.reconcile) đã chuyển trả tiền ở ngân hàng và bấm "Đã hoàn tiền": trong MỘT transaction,
   * khoá đơn, kiểm đơn đang cần hoàn, lưu mã tham chiếu lệnh chuyển, ghi chú, email nhân viên, giờ hoàn; tắt cờ; ghi
   * order_status_history với trạng thái đơn GIỮ NGUYÊN. Khoản thiếu / thừa của đơn được ghi là đã xử lý (vẫn MATCHED).
   * Sau khi commit phát order-status-changed (trạng thái không đổi) để ai-bridge ghi refund_required = false sang chatbot;
   * mail thấy `refundedAt` bằng `updatedAt` (lần ghi cuối là hoàn tiền) nên không gửi lại thư trạng thái.
   */
  async markRefunded(request: StaffOrderMarkRefundedTcpRequest): Promise<StaffOrderDetailTcpResponse> {
    const bankReference = String(request.bankReference ?? '').trim();
    const note = String(request.note ?? '').trim() || null;
    if (
      bankReference.length < REFUND_REFERENCE_MIN ||
      bankReference.length > REFUND_REFERENCE_MAX ||
      (note?.length ?? 0) > REFUND_NOTE_MAX
    ) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'bankReference' });
    }

    const orderId = await runInTransaction(this.dataSource, async (manager) => {
      const order = await this.orderRepository.lockByCode(String(request.orderCode ?? ''), manager);
      if (!order || order.orderStatus === ORDER_STATUS.INITIALIZING || order.orderStatus === ORDER_STATUS.ABORTED) {
        throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
      }
      const payment = await this.paymentRepository.lockByOrderId(order.id, manager);
      const hasPendingExcess = payment
        ? await this.bankTransferRepository.hasPendingExcess(payment.id, manager)
        : false;
      const error = checkMarkRefunded(order, hasPendingExcess);
      if (error) {
        throw rpcError(ERROR_CODE[error], HttpStatus.CONFLICT, {
          refundedAt: order.refundedAt ? order.refundedAt.toISOString() : null,
        });
      }

      const now = new Date();
      const staffEmail = String(request.staffEmail ?? '').trim() || request.staffId;
      await manager.update(
        Order,
        { id: order.id },
        {
          refundRequired: false,
          refundedAt: now,
          refundedBy: staffEmail,
          refundReference: bankReference,
          refundNote: note,
          // Cùng mốc với refundedAt: sự kiện mang hai giá trị bằng nhau, mail biết lần ghi cuối là hoàn tiền (không gửi
          // lại thư trạng thái). TypeORM dùng giá trị này thay cho CURRENT_TIMESTAMP khi cột được đặt tường minh.
          updatedAt: now,
        },
      );
      if (payment) {
        await this.bankTransferRepository.resolveRefundedAtOrder(
          payment.id,
          { resolvedBy: request.staffId, resolvedNote: refundHistoryReason(bankReference), resolvedAt: now },
          manager,
        );
      }
      await this.orderRepository.addHistory(
        order.id,
        order.orderStatus,
        request.staffId,
        refundHistoryReason(bankReference),
        manager,
      );
      return order.id;
    });

    const order = (await this.orderRepository.findById(orderId)) as Order;
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order, { reason: order.cancelReason });
    return this.getOne(order.orderCode);
  }

  async getStatusCounts(request: OrderStatusCountsTcpRequest): Promise<OrderStatusCountsTcpResponse> {
    return this.orderRepository.countByStatusGroup(vnDayRange(request?.dateFrom, request?.dateTo));
  }

  /**
   * Xác nhận đơn bằng saga ORDER_CONFIRM. Lỗi nghiệp vụ (sai trạng thái, đang có người xác nhận) trả nguyên;
   * pdf-generator hoặc media không trả lời (hoặc chưa đọc được cài đặt cửa hàng để in hoá đơn) thì saga đã hoàn tác và
   * trả INVOICE_GENERATION_FAILED (503): đơn vẫn chờ xác nhận.
   */
  async confirm(request: StaffOrderConfirmTcpRequest, processId?: string): Promise<OrderDetailTcpResponse> {
    const result = await this.orchestrator.execute(this.confirmSaga.definition(), {
      processId,
      orderCode: request.orderCode.trim().toUpperCase(),
      staffId: request.staffId,
    });

    if (result.status !== SAGA_STATUS.COMPLETED) {
      const code = result.error instanceof RpcException ? (result.error.getError() as { code?: string }).code : null;
      // Bước cuối từ chối vì trạng thái vừa đổi (khách tự huỷ): báo đúng lý do.
      if (code === ERROR_CODE.ORDER_STATUS_LOCKED || code === ERROR_CODE.INVALID_ORDER_STATUS_TRANSITION)
        throw result.error;
      this.logger.warn(`Xác nhận đơn ${request.orderCode} chưa được (bước ${result.failedStep}), đã hoàn tác`);
      throw rpcError(ERROR_CODE.INVOICE_GENERATION_FAILED, HttpStatus.SERVICE_UNAVAILABLE, {
        failedStep: result.failedStep,
      });
    }

    const order = (await this.orderRepository.findById(result.context.orderId as string)) as Order;
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_CONFIRMED, order, { invoiceFileUrl: order.invoiceFileUrl });
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order);
    return { order: toOrderDto(order) };
  }

  /**
   * Chuyển "Đang giao" hoặc "Đã giao" (chỉ đi tiến). Đơn COD giao xong thì đã thu tiền: orders và payments cùng
   * đổi trong một transaction.
   */
  async updateStatus(request: StaffOrderUpdateStatusTcpRequest): Promise<OrderDetailTcpResponse> {
    if (!(STAFF_SETTABLE_STATUSES as readonly ORDER_STATUS[]).includes(request.orderStatus)) {
      throw rpcError(ERROR_CODE.INVALID_ORDER_STATUS_TRANSITION, HttpStatus.BAD_REQUEST, {
        orderStatus: request.orderStatus,
      });
    }

    const orderId = await runInTransaction(this.dataSource, async (manager) => {
      const order = await this.orderRepository.lockByCode(request.orderCode, manager);
      if (!order || order.orderStatus === ORDER_STATUS.INITIALIZING || order.orderStatus === ORDER_STATUS.ABORTED) {
        throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
      }
      const error = checkTransition(order.orderStatus, request.orderStatus, 'STAFF');
      if (error) throw rpcError(ERROR_CODE[error], HttpStatus.BAD_REQUEST, { orderStatus: order.orderStatus });

      const now = new Date();
      const paymentStatus =
        request.orderStatus === ORDER_STATUS.DELIVERED
          ? paymentStatusAfterDelivery(order.paymentMethod, order.paymentStatus)
          : order.paymentStatus;
      const becomesPaid = paymentStatus === PAYMENT_STATUS.PAID && order.paymentStatus !== PAYMENT_STATUS.PAID;

      await manager.update(
        Order,
        { id: order.id },
        {
          orderStatus: request.orderStatus,
          paymentStatus,
          handledBy: request.staffId,
          ...(becomesPaid ? { paidAt: now } : {}),
        },
      );
      if (becomesPaid && order.paymentMethod === PAYMENT_METHOD.COD) {
        const payment = await this.paymentRepository.lockByOrderId(order.id, manager);
        if (payment) {
          await this.paymentRepository.update(
            payment.id,
            { status: PAYMENT_RECORD_STATUS.PAID, paidAmount: payment.amount, paidAt: now },
            manager,
          );
        }
      }
      await this.orderRepository.addHistory(order.id, request.orderStatus, request.staffId, null, manager);
      return order.id;
    });

    const order = (await this.orderRepository.findById(orderId)) as Order;
    // Catalog nghe sự kiện này: khi "đã giao" thì chốt số hàng đang giữ thành đã bán.
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order);
    return { order: toOrderDto(order) };
  }

  /** Từ chối (chỉ đơn chờ xác nhận) hoặc huỷ đơn bằng saga ORDER_CANCEL; đơn đã thanh toán được gắn cờ hoàn tiền tay. */
  async cancel(request: StaffOrderCancelTcpRequest, processId?: string): Promise<OrderDetailTcpResponse> {
    const reason = request.reason?.trim();
    if (!reason) throw rpcError(ERROR_CODE.CANCEL_REASON_REQUIRED, HttpStatus.BAD_REQUEST);
    const order = await this.cancelService.cancel(
      {
        orderCode: request.orderCode,
        actor: 'STAFF',
        actorId: request.staffId,
        reason,
        cause: 'CANCELLED',
        rejectOnly: request.rejectOnly,
      },
      processId,
    );
    return { order: toOrderDto(order) };
  }

  private async requireOrder(orderCode: string): Promise<Order> {
    const order = await this.orderRepository.findByCode(String(orderCode ?? ''), { withHistory: true });
    if (!order) throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return order;
  }
}
