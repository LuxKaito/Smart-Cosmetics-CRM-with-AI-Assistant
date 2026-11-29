import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { ShippingAddressDto } from '@common/interfaces/gateway/order/order.dto';
import { StockItem } from '@common/interfaces/tcp/contracts/catalog.contract';
import { SagaDefinition } from '@common/saga-orchestration/saga.types';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { CART_STATUS } from '../../cart/entities/cart.entity';
import { CartRepository } from '../../cart/repositories/cart.repository';
import { CheckoutCalculation } from '../../checkout/services/checkout.service';
import { CatalogGateway } from '../../integration/services/catalog.gateway';
import { Payment, PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import { PaymentRepository } from '../../payment/repositories/payment.repository';
import { SepayService } from '../../payment/services/sepay.service';
import { SAGA_TYPE } from '../../saga/entities/saga-instance.entity';
import { VoucherRepository } from '../../voucher/repositories/voucher.repository';
import { OrderItem } from '../entities/order-item.entity';
import { SYSTEM_ACTOR } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { OrderRepository } from '../repositories/order.repository';
import { OrderCodeService } from '../services/order-code.service';
import { toPaymentCode } from '../../payment/utils/transfer-matching.util';

/** Dữ liệu saga đặt hàng lưu trong saga_instances.context: đủ để hoàn tác sau khi dịch vụ khởi động lại. */
export interface OrderPlaceContext {
  processId?: string;
  customerCode: string;
  cartId: string;
  paymentMethod: PAYMENT_METHOD;
  /** Hàng cần giữ ở catalog; dòng giá flash mang `flashSaleItemId` để catalog trừ suất. */
  items: StockItem[];
  /** Có sau bước CREATE_ORDER. */
  orderId?: string;
  orderCode?: string;
}

/** Những gì bước CREATE_ORDER cần để ghi đơn; chỉ có ở lần chạy đầu, không lưu vào saga. */
export interface OrderDraft {
  customerName: string;
  customerEmail: string | null;
  shippingAddress: ShippingAddressDto;
  note: string | null;
  calculation: CheckoutCalculation;
}

export const ORDER_PLACE_STEPS = {
  CREATE_ORDER: 'CREATE_ORDER',
  RESERVE_STOCK: 'RESERVE_STOCK',
  ACTIVATE_ORDER: 'ACTIVATE_ORDER',
} as const;

/**
 * Saga đặt hàng (Hình 6.3 của tài liệu thiết kế):
 *  1. CREATE_ORDER   order, một transaction: lấy mã DH, tạo đơn INITIALIZING, dòng hàng, lượt dùng voucher, thanh toán,
 *                    lịch sử và dòng saga.            Hoàn tác: đơn ABORTED, trả lượt voucher, huỷ thanh toán.
 *  2. RESERVE_STOCK  catalog giữ tồn kho theo mã DH.   Hoàn tác: catalog trả tồn kho theo mã DH.
 *  3. ACTIVATE_ORDER order, một transaction: kích hoạt đơn (COD → chờ xác nhận, SEPAY → chờ thanh toán),
 *                    chuyển giỏ thành đã dùng, đánh dấu saga hoàn tất.
 * Đơn được tạo TRƯỚC khi giữ kho, nên không có trường hợp kho bị giữ mà không biết thuộc đơn nào.
 */
@Injectable()
export class OrderPlaceSaga {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly orderCodeService: OrderCodeService,
    private readonly orderRepository: OrderRepository,
    private readonly voucherRepository: VoucherRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly cartRepository: CartRepository,
    private readonly catalogGateway: CatalogGateway,
    private readonly sepayService: SepayService,
  ) {}

  /**
   * @param draft dữ liệu đơn cần tạo. Tác vụ khôi phục gọi không có `draft`: saga dang dở luôn đã qua bước 1
   *   (dòng saga được tạo trong transaction của bước 1) nên bước 1 không bao giờ chạy lại.
   */
  definition(draft?: OrderDraft): SagaDefinition<OrderPlaceContext> {
    return {
      type: SAGA_TYPE.ORDER_PLACE,
      recovery: 'compensate',
      createWithFirstStep: true,
      steps: [
        {
          name: ORDER_PLACE_STEPS.CREATE_ORDER,
          execute: async (context, handle) => {
            if (!draft) throw new Error('Bước CREATE_ORDER không chạy lại được khi khôi phục');
            await this.createOrder(context, draft, (manager, order) =>
              handle.commit(manager, { orderId: order.id, orderCode: order.orderCode }, order.id),
            );
          },
          compensate: (context) => this.abortOrder(context),
        },
        {
          name: ORDER_PLACE_STEPS.RESERVE_STOCK,
          execute: async (context) => {
            await this.catalogGateway.reserveStock(
              { orderCode: context.orderCode as string, customerCode: context.customerCode, items: context.items },
              context.processId,
            );
          },
          // Gọi cả khi lần giữ kho hết thời hạn chờ: catalog có thể đã giữ. Trả kho theo mã đơn gọi lặp không gây sai.
          compensate: async (context) => {
            if (context.orderCode) await this.catalogGateway.releaseStock(context.orderCode, context.processId);
          },
        },
        {
          name: ORDER_PLACE_STEPS.ACTIVATE_ORDER,
          execute: async (context, handle) => {
            await this.activateOrder(context, (manager) => handle.commit(manager));
          },
        },
      ],
    };
  }

  /** Bước 1: mọi thứ thuộc order_db của một đơn mới, trong một transaction (mục 7.7). */
  private async createOrder(
    context: OrderPlaceContext,
    draft: OrderDraft,
    commitSaga: (manager: EntityManager, order: Order) => Promise<void>,
  ): Promise<void> {
    const { calculation, shippingAddress } = draft;
    const isTransfer = context.paymentMethod === PAYMENT_METHOD.SEPAY;
    const now = new Date();

    await runInTransaction(this.dataSource, async (manager) => {
      const orderCode = await this.orderCodeService.next(manager);

      const order = await manager.save(
        Order,
        manager.create(Order, {
          orderCode,
          customerCode: context.customerCode,
          customerName: draft.customerName,
          customerEmail: draft.customerEmail,
          subtotal: calculation.priced.subtotal,
          itemDiscount: calculation.priced.itemDiscount,
          voucherDiscount: calculation.voucherDiscount,
          voucherCode: calculation.applied?.voucher.code ?? null,
          shippingFee: calculation.shipping.fee,
          totalAmount: calculation.total,
          paymentMethod: context.paymentMethod,
          paymentStatus: isTransfer ? PAYMENT_STATUS.PENDING : PAYMENT_STATUS.UNPAID,
          orderStatus: ORDER_STATUS.INITIALIZING,
          note: draft.note,
          shipFullName: shippingAddress.fullName,
          shipPhone: shippingAddress.phone,
          shipProvince: shippingAddress.province,
          shipDistrict: shippingAddress.district,
          shipWard: shippingAddress.ward,
          shipAddressLine: shippingAddress.addressLine,
        }),
      );

      await manager.insert(
        OrderItem,
        calculation.priced.items.map((item) => ({
          orderId: order.id,
          productCode: item.productId,
          nameSnapshot: item.name,
          imageSnapshot: item.image,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          originalUnitPrice: item.originalUnitPrice,
          lineTotal: item.lineTotal,
          flashSaleItemId: item.flashSaleItemId ?? null,
        })),
      );

      if (calculation.applied) {
        const { voucher } = calculation.applied;
        // Kiểm lại trong transaction, sau khi đã khoá dòng ví: giữa lúc tính tiền và lúc này voucher có thể đã bị dùng.
        if (!(await this.voucherRepository.lockWalletEntry(context.customerCode, voucher.id, manager))) {
          throw rpcError(ERROR_CODE.VOUCHER_NOT_SAVED, HttpStatus.BAD_REQUEST, { code: voucher.code });
        }
        const used =
          (await this.voucherRepository.countUsageByCustomer(context.customerCode, [voucher.id], manager)).get(
            voucher.id,
          ) ?? 0;
        if (voucher.perUserLimit > 0 && used >= voucher.perUserLimit) {
          throw rpcError(ERROR_CODE.VOUCHER_USAGE_LIMIT_REACHED, HttpStatus.BAD_REQUEST, { code: voucher.code });
        }
        if (!(await this.voucherRepository.incrementUsage(voucher.id, manager))) {
          throw rpcError(ERROR_CODE.VOUCHER_NOT_AVAILABLE, HttpStatus.BAD_REQUEST, {
            code: voucher.code,
            reason: 'OUT_OF_USES',
          });
        }
        await this.voucherRepository.addRedemption(
          {
            voucherId: voucher.id,
            orderId: order.id,
            customerCode: context.customerCode,
            discountAmount: calculation.voucherDiscount,
          },
          manager,
        );
      }

      await manager.insert(Payment, {
        orderId: order.id,
        method: context.paymentMethod,
        amount: calculation.total,
        paidAmount: 0,
        status: PAYMENT_RECORD_STATUS.PENDING,
        // Nội dung chuyển khoản là mã thanh toán LB… (cùng chữ số với mã đơn), xem transfer-matching.util.
        transferContent: toPaymentCode(orderCode),
        qrUrl: isTransfer ? this.sepayService.qrUrl(calculation.total, toPaymentCode(orderCode)) : null,
        dueAt: isTransfer ? this.sepayService.dueAt(now, calculation.holdMinutes) : null,
      });

      await this.orderRepository.addHistory(order.id, ORDER_STATUS.INITIALIZING, context.customerCode, null, manager);
      await commitSaga(manager, order);
    });
  }

  /**
   * Bước 3: kích hoạt đơn. Việc đánh dấu saga hoàn tất nằm trong cùng transaction: nếu ghi riêng mà dịch vụ dừng
   * ở giữa, tác vụ khôi phục sẽ hoàn tác một đơn đang hoạt động.
   */
  private async activateOrder(
    context: OrderPlaceContext,
    commitSaga: (manager: EntityManager) => Promise<void>,
  ): Promise<void> {
    await runInTransaction(this.dataSource, async (manager) => {
      const order = await this.orderRepository.lockById(context.orderId as string, manager);
      if (!order || order.orderStatus !== ORDER_STATUS.INITIALIZING) {
        throw new Error(`Đơn ${context.orderCode} không còn ở trạng thái khởi tạo`);
      }
      // Khách bấm đặt hàng hai lần cùng lúc: cả hai saga đều tính tiền trên cùng một giỏ. Khoá giỏ ở đây để chỉ saga
      // đầu tiên kích hoạt được đơn; saga sau thấy giỏ đã thành đơn thì lỗi và được hoàn tác (trả kho, trả voucher).
      const cart = await this.cartRepository.lockById(context.cartId, manager);
      if (!cart || cart.status !== CART_STATUS.ACTIVE) {
        throw rpcError(ERROR_CODE.CART_EMPTY, HttpStatus.CONFLICT, { reason: 'CART_ALREADY_ORDERED' });
      }

      // Đơn chuyển khoản không còn gì phải trả (voucher phủ hết) thì coi như đã thanh toán.
      const awaitsTransfer = order.paymentMethod === PAYMENT_METHOD.SEPAY && order.totalAmount > 0;
      const paidByVoucher = order.paymentMethod === PAYMENT_METHOD.SEPAY && order.totalAmount === 0;
      const status = awaitsTransfer ? ORDER_STATUS.PENDING_PAYMENT : ORDER_STATUS.PENDING_CONFIRMATION;

      await manager.update(
        Order,
        { id: order.id },
        {
          orderStatus: status,
          ...(paidByVoucher ? { paymentStatus: PAYMENT_STATUS.PAID, paidAt: new Date() } : {}),
        },
      );
      if (paidByVoucher) {
        const payment = await this.paymentRepository.lockByOrderId(order.id, manager);
        if (payment)
          await this.paymentRepository.update(
            payment.id,
            { status: PAYMENT_RECORD_STATUS.PAID, paidAt: new Date() },
            manager,
          );
      }
      await this.orderRepository.addHistory(order.id, status, context.customerCode, null, manager);
      // Giỏ đã thành đơn. Khách thêm hàng lần sau sẽ có giỏ mới.
      await this.cartRepository.setStatus(context.cartId, CART_STATUS.CONVERTED, manager);
      await commitSaga(manager);
    });
  }

  /**
   * Hoàn tác bước 1: đơn thành ABORTED (không xoá, để dấu vết saga và các bảng tham chiếu còn nguyên),
   * trả lượt voucher, huỷ thanh toán. Chỉ tác động khi đơn còn INITIALIZING nên gọi lặp không gây sai,
   * và không bao giờ đụng tới một đơn đã kích hoạt.
   */
  private async abortOrder(context: OrderPlaceContext): Promise<void> {
    if (!context.orderId) return;
    await runInTransaction(this.dataSource, async (manager) => {
      const order = await this.orderRepository.lockById(context.orderId as string, manager);
      if (!order || order.orderStatus !== ORDER_STATUS.INITIALIZING) return;

      await manager.update(
        Order,
        { id: order.id },
        { orderStatus: ORDER_STATUS.ABORTED, paymentStatus: PAYMENT_STATUS.CANCELLED },
      );
      const payment = await this.paymentRepository.lockByOrderId(order.id, manager);
      if (payment)
        await this.paymentRepository.update(payment.id, { status: PAYMENT_RECORD_STATUS.CANCELLED }, manager);
      await this.voucherRepository.releaseRedemption(order.id, manager);
      await this.orderRepository.addHistory(
        order.id,
        ORDER_STATUS.ABORTED,
        SYSTEM_ACTOR,
        'Saga đặt hàng bị hoàn tác',
        manager,
      );
    });
  }
}
