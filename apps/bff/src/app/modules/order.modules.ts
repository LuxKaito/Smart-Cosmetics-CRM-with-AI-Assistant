import { Type } from '@nestjs/common';
import { AdminOverviewModule } from './admin-overview/admin-overview.module';
import { AdminPaymentModule } from './admin-payment/admin-payment.module';
import { AdminVoucherModule } from './admin-voucher/admin-voucher.module';
import { CartModule } from './cart/cart.module';
import { CheckoutModule } from './checkout/checkout.module';
import { OrderModule } from './order/order.module';
import { PaymentModule } from './payment/payment.module';
import { StaffOrderModule } from './staff-order/staff-order.module';
import { StaffOverviewModule } from './staff-overview/staff-overview.module';
import { VoucherModule } from './voucher/voucher.module';
import { WebhookModule } from './webhook/webhook.module';

/** Các module BFF của nhóm order: cart, voucher, checkout, order, payment, webhook, staff-order, admin-voucher, admin-overview, staff-overview. Thêm module mới của nhóm vào mảng này; không sửa app.module.ts. */
export const ORDER_MODULES: Type[] = [
  CartModule,
  VoucherModule,
  CheckoutModule,
  OrderModule,
  PaymentModule,
  WebhookModule,
  StaffOrderModule,
  AdminVoucherModule,
  AdminPaymentModule,
  AdminOverviewModule,
  StaffOverviewModule,
];
