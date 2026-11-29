import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { CHECKOUT_PAYMENT_METHODS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import {
  HasPurchasedProductTcpRequest,
  HasPurchasedProductTcpResponse,
  OrderCancelByCustomerTcpRequest,
  OrderCreateTcpRequest,
  OrderCreateTcpResponse,
  OrderDetailTcpResponse,
  OrderGetOneTcpRequest,
  OrderListTcpResponse,
} from '@common/interfaces/tcp/order';
import { SagaOrchestrator } from '@common/saga-orchestration/saga-orchestrator';
import { SAGA_STATUS } from '@common/saga-orchestration/saga.types';
import { rpcError } from '@common/utils/rpc.util';
import { CheckoutService } from '../../checkout/services/checkout.service';
import { BankTransferRepository } from '../../payment/repositories/bank-transfer.repository';
import { PaymentRepository } from '../../payment/repositories/payment.repository';
import { SagaRecoveryService } from '../../saga/services/saga-recovery.service';
import { Order } from '../entities/order.entity';
import { toOrderDto, toOrderPaymentDto } from '../mappers/order.mapper';
import { OrderRepository } from '../repositories/order.repository';
import { OrderPlaceContext, OrderPlaceSaga } from '../sagas/order-place.saga';
import { OrderCancelService } from './order-cancel.service';
import { OrderEventPublisher } from './order-event.publisher';
import { toStockItems } from '../utils/order-lines.util';

const DEFAULT_CUSTOMER_CANCEL_REASON = 'Khách hàng hủy';

/** Đơn hàng phía khách: đặt hàng, xem đơn của mình, tự huỷ. */
@Injectable()
export class OrderService implements OnModuleInit {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly orchestrator: SagaOrchestrator,
    private readonly placeSaga: OrderPlaceSaga,
    private readonly sagaRecovery: SagaRecoveryService,
    private readonly checkoutService: CheckoutService,
    private readonly orderRepository: OrderRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly bankTransferRepository: BankTransferRepository,
    private readonly cancelService: OrderCancelService,
    private readonly eventPublisher: OrderEventPublisher,
  ) {}

  onModuleInit(): void {
    this.sagaRecovery.register(this.placeSaga.definition());
  }

  /**
   * Đặt hàng từ giỏ hiện tại của khách bằng saga ORDER_PLACE. Máy chủ tính lại toàn bộ tiền; `expectedTotal` (tổng khách
   * vừa thấy ở tóm tắt) chỉ dùng để so: khác tổng tính lại (giá, flash, phí giao hàng, voucher vừa đổi) thì 409
   * PRICE_CHANGED kèm tóm tắt mới, trước khi giữ hàng, để khách xem lại rồi bấm đặt lần nữa.
   * Saga lỗi (hết hàng, catalog không trả lời...) thì đã được hoàn tác trước khi lỗi được trả về.
   */
  async create(request: OrderCreateTcpRequest, processId?: string): Promise<OrderCreateTcpResponse> {
    if (!(CHECKOUT_PAYMENT_METHODS as readonly PAYMENT_METHOD[]).includes(request.paymentMethod)) {
      throw rpcError(ERROR_CODE.UNSUPPORTED_PAYMENT_METHOD, HttpStatus.BAD_REQUEST);
    }

    const calculation = await this.checkoutService.calculate(
      request.customerCode,
      { province: request.shippingAddress.province, voucherCode: request.voucherCode },
      processId,
    );
    // Admin tắt phương thức ở trang Cài đặt trong lúc khách đang ở trang thanh toán: báo rõ, không tạo đơn.
    if (!(calculation.paymentMethods as readonly PAYMENT_METHOD[]).includes(request.paymentMethod)) {
      throw rpcError(ERROR_CODE.PAYMENT_METHOD_DISABLED, HttpStatus.BAD_REQUEST, {
        paymentMethod: request.paymentMethod,
        availablePaymentMethods: calculation.paymentMethods,
      });
    }
    if (typeof request.expectedTotal === 'number' && request.expectedTotal !== calculation.total) {
      throw rpcError(ERROR_CODE.PRICE_CHANGED, HttpStatus.CONFLICT, {
        expectedTotal: request.expectedTotal,
        total: calculation.total,
        summary: this.checkoutService.toSummary(calculation),
      });
    }

    const context: OrderPlaceContext = {
      processId,
      customerCode: request.customerCode,
      cartId: calculation.cart.id,
      paymentMethod: request.paymentMethod,
      // Dòng flash mang khoá dòng flash sang bước giữ hàng: catalog trừ suất trong cùng transaction (quy tắc 5).
      // Mỗi dòng một biến thể: catalog trừ đúng tồn kho biến thể.
      items: toStockItems(calculation.priced.items),
    };
    const result = await this.orchestrator.execute(
      this.placeSaga.definition({
        customerName: request.customerName,
        customerEmail: request.customerEmail,
        shippingAddress: request.shippingAddress,
        note: request.note?.trim() || null,
        calculation,
      }),
      context,
    );

    if (result.status !== SAGA_STATUS.COMPLETED) {
      // Lỗi nghiệp vụ (hết hàng, dịch vụ không sẵn sàng) trả nguyên cho khách; lỗi khác thì báo chung.
      if (result.error instanceof RpcException) throw result.error;
      this.logger.error(
        `Đặt hàng thất bại ở bước ${result.failedStep}: ${(result.error as Error)?.message ?? result.error}`,
      );
      throw rpcError(ERROR_CODE.ORDER_PLACEMENT_FAILED, HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const order = (await this.orderRepository.findById(result.context.orderId as string)) as Order;
    const isTransfer = order.paymentMethod === PAYMENT_METHOD.SEPAY;
    const payment = isTransfer ? await this.paymentRepository.findByOrderId(order.id) : null;

    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_CREATED, order, {
      payment:
        payment && payment.dueAt
          ? {
              qrUrl: payment.qrUrl ?? '',
              transferContent: payment.transferContent,
              amount: payment.amount,
              dueAt: payment.dueAt.toISOString(),
            }
          : null,
    });

    const dto = toOrderDto(order);
    // Đường dẫn tương đối của frontend (đã chốt trong bản hướng dẫn chung).
    return isTransfer && order.totalAmount > 0
      ? { order: dto, paymentUrl: `/checkout/payment?orderId=${order.orderCode}` }
      : { order: dto, successUrl: `/checkout/success?orderId=${order.orderCode}` };
  }

  async getMyList(customerCode: string): Promise<OrderListTcpResponse> {
    const orders = await this.orderRepository.findByCustomer(customerCode);
    return { orders: orders.map((order) => toOrderDto(order)) };
  }

  /**
   * Khách chỉ thấy đơn của chính mình; đơn của người khác trả 404 như thể không tồn tại.
   * Kèm khối thanh toán: mã thanh toán LB…, đã nhận / còn thiếu, mã tham chiếu ngân hàng của các khoản đã nhận.
   */
  async getOne(request: OrderGetOneTcpRequest): Promise<OrderDetailTcpResponse> {
    const order = await this.orderRepository.findByCode(request.orderCode, { withHistory: true });
    if (!order || order.customerCode !== request.customerCode)
      throw rpcError(ERROR_CODE.ORDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    const payment = await this.paymentRepository.findByOrderId(order.id);
    const transfers = payment ? await this.bankTransferRepository.findByPaymentId(payment.id) : [];
    return { order: { ...toOrderDto(order, true), payment: payment ? toOrderPaymentDto(payment, transfers) : null } };
  }

  async cancelByCustomer(
    request: OrderCancelByCustomerTcpRequest,
    processId?: string,
  ): Promise<OrderDetailTcpResponse> {
    const order = await this.cancelService.cancel(
      {
        orderCode: request.orderCode,
        actor: 'CUSTOMER',
        actorId: request.customerCode,
        ownerCustomerCode: request.customerCode,
        reason: request.reason?.trim() || DEFAULT_CUSTOMER_CANCEL_REASON,
        cause: 'CANCELLED',
      },
      processId,
    );
    return { order: toOrderDto(order) };
  }

  /** Khách đã có đơn ĐÃ GIAO chứa sản phẩm chưa (để dịch vụ khác kiểm điều kiện đánh giá nếu cần). */
  async hasPurchased(request: HasPurchasedProductTcpRequest): Promise<HasPurchasedProductTcpResponse> {
    const orderCode = await this.orderRepository.findDeliveredOrderCode(
      request.customerCode,
      request.productCode.toUpperCase(),
    );
    return { purchased: orderCode !== null, orderCode };
  }
}
