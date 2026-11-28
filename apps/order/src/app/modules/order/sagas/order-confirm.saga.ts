import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { SAGA_STATUS, SagaDefinition } from '@common/saga-orchestration/saga.types';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { InvoiceGateway } from '../../integration/services/invoice.gateway';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { BankTransferRepository } from '../../payment/repositories/bank-transfer.repository';
import { PaymentRepository } from '../../payment/repositories/payment.repository';
import { SagaInstance, SAGA_TYPE } from '../../saga/entities/saga-instance.entity';
import { Order } from '../entities/order.entity';
import { toInvoiceRequest, toPaymentReceipt } from '../mappers/order.mapper';
import { OrderRepository } from '../repositories/order.repository';
import { checkTransition } from '../utils/order-state.util';

export interface OrderConfirmContext {
  processId?: string;
  orderCode: string;
  /** users.id của nhân viên xác nhận. */
  staffId: string;
  orderId?: string;
  /** Nội dung PDF (base64); chỉ giữ trong bộ nhớ, không lưu vào saga_instances. */
  pdfBase64?: string;
  invoiceUrl?: string;
  invoicePublicId?: string;
}

export const ORDER_CONFIRM_STEPS = {
  CLAIM_ORDER: 'CLAIM_ORDER',
  GENERATE_INVOICE: 'GENERATE_INVOICE',
  UPLOAD_INVOICE: 'UPLOAD_INVOICE',
  CONFIRM_ORDER: 'CONFIRM_ORDER',
} as const;

/** Thư mục chứa hoá đơn bên media. */
const INVOICE_FOLDER = 'invoices';

/**
 * Saga xác nhận đơn (mục 6.6 của tài liệu thiết kế; saga 4 bước của khoá học, bỏ bước tạo thanh toán):
 *  1. CLAIM_ORDER      order, một transaction: khoá đơn, kiểm "đang chờ xác nhận" và không có lần xác nhận nào khác
 *                      đang chạy, tạo dòng saga. Hai nhân viên bấm cùng lúc: người sau nhận ORDER_BEING_PROCESSED.
 *  2. GENERATE_INVOICE pdf-generator dựng hoá đơn.
 *  3. UPLOAD_INVOICE   media lưu tệp.                     Hoàn tác: media xoá tệp.
 *  4. CONFIRM_ORDER    order, một transaction: kiểm lại trạng thái, lưu đường dẫn hoá đơn, người xử lý, CONFIRMED.
 * Mọi lời gọi có thời hạn chờ (ORDER_INVOICE_TIMEOUT_MS), nên pdf-generator hay media không trả lời thì việc xác nhận
 * không treo: saga hoàn tác, đơn vẫn "chờ xác nhận" và nhân viên bấm lại khi dịch vụ chạy lại.
 * Giới hạn: lần tải lên hết thời hạn chờ mà media vẫn lưu được tệp thì order không biết mã tệp để xoá (tệp mồ côi).
 */
@Injectable()
export class OrderConfirmSaga {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orderRepository: OrderRepository,
    private readonly invoiceGateway: InvoiceGateway,
    private readonly settingsGateway: SettingsGateway,
    private readonly paymentRepository: PaymentRepository,
    private readonly bankTransferRepository: BankTransferRepository,
  ) {}

  definition(): SagaDefinition<OrderConfirmContext> {
    return {
      type: SAGA_TYPE.ORDER_CONFIRM,
      recovery: 'compensate',
      createWithFirstStep: true,
      // Nội dung PDF có thể vài trăm KB: không ghi vào jsonb. Sau khi khởi động lại saga chỉ còn hoàn tác nên không cần.
      toPersistedContext: (context) => ({ ...context, pdfBase64: undefined }),
      steps: [
        {
          name: ORDER_CONFIRM_STEPS.CLAIM_ORDER,
          execute: async (context, handle) => {
            await runInTransaction(this.dataSource, async (manager) => {
              const order = await this.claim(context.orderCode, manager);
              await handle.commit(manager, { orderId: order.id, orderCode: order.orderCode }, order.id);
            });
          },
        },
        {
          name: ORDER_CONFIRM_STEPS.GENERATE_INVOICE,
          execute: async (context) => {
            const order = (await this.orderRepository.findById(context.orderId as string)) as Order;
            // Thông tin cửa hàng in trên hoá đơn lấy từ cài đặt; chưa đọc được lần nào thì SETTINGS_UNAVAILABLE, saga
            // hoàn tác và đơn vẫn "chờ xác nhận" như khi pdf-generator không trả lời.
            const { shop } = await this.settingsGateway.get(context.processId);
            // Đơn SePay: hoá đơn in mã thanh toán và mã tham chiếu ngân hàng của các khoản đã nhận.
            const payment = await this.paymentRepository.findByOrderId(order.id);
            const transfers = payment ? await this.bankTransferRepository.findByPaymentId(payment.id) : [];
            const pdfBase64 = await this.invoiceGateway.createInvoicePdf(
              toInvoiceRequest(order, shop, toPaymentReceipt(payment, transfers)),
              context.processId,
            );
            if (typeof pdfBase64 !== 'string' || pdfBase64.length === 0)
              throw new Error('pdf-generator trả về hoá đơn rỗng');
            return { pdfBase64 };
          },
        },
        {
          name: ORDER_CONFIRM_STEPS.UPLOAD_INVOICE,
          execute: async (context) => {
            const file = await this.invoiceGateway.uploadFile(
              {
                fileName: `${context.orderCode}.pdf`,
                contentBase64: context.pdfBase64 as string,
                mimeType: 'application/pdf',
                folder: INVOICE_FOLDER,
              },
              context.processId,
            );
            return { invoiceUrl: file.url, invoicePublicId: file.publicId, pdfBase64: undefined };
          },
          compensate: async (context) => {
            if (context.invoicePublicId)
              await this.invoiceGateway.destroyFile(context.invoicePublicId, context.processId);
          },
        },
        {
          name: ORDER_CONFIRM_STEPS.CONFIRM_ORDER,
          execute: async (context, handle) => {
            await runInTransaction(this.dataSource, async (manager) => {
              const order = await this.orderRepository.lockById(context.orderId as string, manager);
              // Khách có thể đã tự huỷ trong lúc dựng hoá đơn: khi đó saga hoàn tác và xoá tệp.
              const error = order
                ? checkTransition(order.orderStatus, ORDER_STATUS.CONFIRMED, 'STAFF')
                : 'INVALID_ORDER_STATUS_TRANSITION';
              if (!order || error) {
                throw rpcError(ERROR_CODE[error ?? 'INVALID_ORDER_STATUS_TRANSITION'], HttpStatus.BAD_REQUEST, {
                  orderStatus: order?.orderStatus ?? null,
                });
              }
              await manager.update(
                Order,
                { id: order.id },
                {
                  orderStatus: ORDER_STATUS.CONFIRMED,
                  invoiceFileUrl: context.invoiceUrl ?? null,
                  invoicePublicId: context.invoicePublicId ?? null,
                  handledBy: context.staffId,
                },
              );
              await this.orderRepository.addHistory(order.id, ORDER_STATUS.CONFIRMED, context.staffId, null, manager);
              await handle.commit(manager);
            });
          },
        },
      ],
    };
  }

  /** Bước 1: khoá đơn và kiểm điều kiện SAU khi có khoá. */
  private async claim(orderCode: string, manager: EntityManager): Promise<Order> {
    const order = await this.orderRepository.lockByCode(orderCode, manager);
    if (!order || order.orderStatus === ORDER_STATUS.INITIALIZING || order.orderStatus === ORDER_STATUS.ABORTED) {
      throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    }
    const error = checkTransition(order.orderStatus, ORDER_STATUS.CONFIRMED, 'STAFF');
    if (error) throw rpcError(ERROR_CODE[error], HttpStatus.BAD_REQUEST, { orderStatus: order.orderStatus });

    // Đang giữ khoá đơn nên dòng saga của lần xác nhận trước (nếu có) đã commit và nhìn thấy được ở đây.
    const running = await manager.count(SagaInstance, {
      where: {
        orderId: order.id,
        sagaType: SAGA_TYPE.ORDER_CONFIRM,
        status: In([SAGA_STATUS.RUNNING, SAGA_STATUS.COMPENSATING]),
      },
    });
    if (running > 0) throw rpcError(ERROR_CODE.ORDER_BEING_PROCESSED, HttpStatus.CONFLICT);
    return order;
  }
}
