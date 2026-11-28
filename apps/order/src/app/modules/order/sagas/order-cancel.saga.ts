import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { SagaDefinition } from '@common/saga-orchestration/saga.types';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { CatalogGateway } from '../../integration/services/catalog.gateway';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import { PaymentRepository } from '../../payment/repositories/payment.repository';
import { SAGA_TYPE } from '../../saga/entities/saga-instance.entity';
import { VoucherRepository } from '../../voucher/repositories/voucher.repository';
import { Order } from '../entities/order.entity';
import { OrderRepository } from '../repositories/order.repository';
import {
  CancelCause,
  checkCustomerCancel,
  checkTransition,
  OrderActor,
  paymentAfterCancel,
} from '../utils/order-state.util';

/** Yêu cầu huỷ một đơn; chỉ có ở lần chạy đầu của saga. */
export interface CancelRequest {
  orderCode: string;
  actor: OrderActor;
  /** Mã khách hàng, id nhân viên hoặc SYSTEM; ghi vào lịch sử trạng thái. */
  actorId: string;
  /** Khách tự huỷ: đơn phải là của khách này. */
  ownerCustomerCode?: string;
  reason: string;
  cause: CancelCause;
  /** Đường "từ chối đơn" của nhân viên: chỉ áp dụng cho đơn đang chờ xác nhận. */
  rejectOnly?: boolean;
  /** "Huỷ thanh toán" ở trang QR: chỉ huỷ khi thanh toán còn chờ và chưa nhận đồng nào (kiểm sau khi khoá). */
  requireNothingPaid?: boolean;
}

export interface OrderCancelContext {
  processId?: string;
  orderCode: string;
  orderId?: string;
}

export const ORDER_CANCEL_STEPS = { CANCEL_ORDER: 'CANCEL_ORDER', RELEASE_STOCK: 'RELEASE_STOCK' } as const;

/**
 * Saga huỷ đơn (mục 6.6 của tài liệu thiết kế):
 *  1. CANCEL_ORDER  order, một transaction: đổi trạng thái đơn và thanh toán, trả lượt voucher, ghi lịch sử, tạo dòng saga.
 *  2. RELEASE_STOCK catalog trả tồn kho theo mã đơn.
 * Bước 2 không được thất bại vĩnh viễn: catalog không trả lời thì saga ở lại RUNNING và tác vụ khôi phục gọi lại
 * cho tới khi thành công (recovery = 'retry'). Khách và nhân viên thấy đơn đã huỷ ngay sau bước 1.
 */
@Injectable()
export class OrderCancelSaga {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orderRepository: OrderRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly voucherRepository: VoucherRepository,
    private readonly catalogGateway: CatalogGateway,
  ) {}

  /** @param request bỏ trống khi tác vụ khôi phục chạy tiếp một saga đã qua bước 1 */
  definition(request?: CancelRequest): SagaDefinition<OrderCancelContext> {
    return {
      type: SAGA_TYPE.ORDER_CANCEL,
      recovery: 'retry',
      createWithFirstStep: true,
      steps: [
        {
          name: ORDER_CANCEL_STEPS.CANCEL_ORDER,
          execute: async (_context, handle) => {
            if (!request) throw new Error('Bước CANCEL_ORDER không chạy lại được khi khôi phục');
            await runInTransaction(this.dataSource, async (manager) => {
              const order = await this.cancelOrder(request, manager);
              await handle.commit(manager, { orderId: order.id, orderCode: order.orderCode }, order.id);
            });
          },
        },
        {
          name: ORDER_CANCEL_STEPS.RELEASE_STOCK,
          execute: async (context) => {
            await this.catalogGateway.releaseStock(context.orderCode, context.processId);
          },
        },
      ],
    };
  }

  /** Bước 1 (mục 7.7): orders, payments, voucher_redemptions, vouchers, order_status_history trong một transaction. */
  private async cancelOrder(request: CancelRequest, manager: EntityManager): Promise<Order> {
    // Khoá đơn trước, thanh toán sau: cùng thứ tự với việc ghi nhận tiền SePay, nên hai việc không khoá chéo nhau.
    const order = await this.orderRepository.lockByCode(request.orderCode, manager);
    const visible =
      order && order.orderStatus !== ORDER_STATUS.INITIALIZING && order.orderStatus !== ORDER_STATUS.ABORTED;
    if (!order || !visible || (request.ownerCustomerCode && order.customerCode !== request.ownerCustomerCode)) {
      throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    }

    const payment = await this.paymentRepository.lockByOrderId(order.id, manager);
    this.assertCancellable(order, request, payment);

    const after = paymentAfterCancel(
      { paymentStatus: order.paymentStatus, paidAmount: payment?.paidAmount ?? 0 },
      request.cause,
    );
    await manager.update(
      Order,
      { id: order.id },
      {
        orderStatus: ORDER_STATUS.CANCELLED,
        paymentStatus: after.paymentStatus,
        paymentFailureReason: after.paymentFailureReason,
        refundRequired: after.refundRequired,
        cancelledAt: new Date(),
        cancelReason: request.reason,
        ...(request.actor === 'STAFF' ? { handledBy: request.actorId } : {}),
      },
    );
    if (payment) await this.paymentRepository.update(payment.id, { status: after.paymentRecordStatus }, manager);
    await this.voucherRepository.releaseRedemption(order.id, manager);
    await this.orderRepository.addHistory(order.id, ORDER_STATUS.CANCELLED, request.actorId, request.reason, manager);
    return order;
  }

  /** Kiểm lại điều kiện SAU khi đã có khoá: trạng thái có thể vừa đổi bởi request khác. */
  private assertCancellable(
    order: Order,
    request: CancelRequest,
    payment: { status: PAYMENT_RECORD_STATUS; dueAt: Date | null; paidAmount: number } | null,
  ): void {
    const paymentStatus = payment?.status ?? null;
    const dueAt = payment?.dueAt ?? null;
    if (request.actor === 'CUSTOMER') {
      const error = checkCustomerCancel(order);
      if (error) throw rpcError(ERROR_CODE[error], HttpStatus.BAD_REQUEST, { orderStatus: order.orderStatus });
      // Tiền có thể vừa về giữa lúc khách bấm và lúc có khoá: đã nhận dù một đồng thì không huỷ ở đường này.
      if (
        request.requireNothingPaid &&
        (paymentStatus !== PAYMENT_RECORD_STATUS.PENDING || (payment?.paidAmount ?? 0) > 0)
      )
        throw rpcError(ERROR_CODE.PAYMENT_CANNOT_BE_CANCELLED, HttpStatus.CONFLICT, {
          orderStatus: order.orderStatus,
          paidAmount: payment?.paidAmount ?? 0,
        });
      return;
    }

    if (request.cause === 'EXPIRED') {
      // Tác vụ hết hạn: chỉ huỷ khi đơn vẫn chờ tiền và thật sự đã quá hạn (tiền có thể vừa về).
      const stillWaiting =
        order.orderStatus === ORDER_STATUS.PENDING_PAYMENT && paymentStatus === PAYMENT_RECORD_STATUS.PENDING;
      if (!stillWaiting || !dueAt || dueAt.getTime() > Date.now()) {
        throw rpcError(ERROR_CODE.ORDER_NOT_PAYABLE, HttpStatus.CONFLICT, { orderStatus: order.orderStatus });
      }
      return;
    }

    const error = checkTransition(order.orderStatus, ORDER_STATUS.CANCELLED, request.actor);
    if (error) throw rpcError(ERROR_CODE[error], HttpStatus.BAD_REQUEST, { orderStatus: order.orderStatus });
    if (request.rejectOnly && order.orderStatus !== ORDER_STATUS.PENDING_CONFIRMATION) {
      throw rpcError(ERROR_CODE.INVALID_ORDER_STATUS_TRANSITION, HttpStatus.BAD_REQUEST, {
        orderStatus: order.orderStatus,
      });
    }
  }
}
