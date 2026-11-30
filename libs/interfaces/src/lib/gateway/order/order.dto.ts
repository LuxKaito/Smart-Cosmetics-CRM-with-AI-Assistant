import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CHECKOUT_PAYMENT_METHODS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
} from '@common/constants/enum/order.enum';
import {
  BANK_TRANSFER_ISSUES,
  BANK_TRANSFER_STATUSES,
  BankTransferIssue,
  BankTransferStatus,
  PAYMENT_RECORD_STATUSES,
  PaymentRecordStatus,
} from '../payment/payment.dto';
import { PaginationDto } from '../product/product.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** Tham số query nhiều giá trị: "A,b" hoặc lặp tham số (?x=A&x=b) → ["A", "B"]; bỏ phần rỗng, trùng. */
const toUpperList = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return value;
  const parts = (Array.isArray(value) ? value : [value]).flatMap((part) =>
    typeof part === 'string' ? part.split(',') : [part],
  );
  return [
    ...new Set(
      parts.map((part) => (typeof part === 'string' ? part.trim().toUpperCase() : part)).filter((part) => part !== ''),
    ),
  ];
};

/** Địa chỉ giao hàng, được chụp lại vào đơn lúc đặt. */
export class ShippingAddressDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fullName: string;

  @ApiProperty({ example: '0901234567' })
  @Transform(trim)
  @IsString()
  @Matches(/^[0-9+][0-9 .-]{7,19}$/, { message: 'phone không hợp lệ' })
  phone: string;

  @ApiProperty({ example: 'TP. Hồ Chí Minh' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  province: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  district: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  ward: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  addressLine: string;
}

/** Thân của `POST /orders`. Không có số tiền nào: máy chủ tính lại toàn bộ từ giỏ và catalog. */
export class CreateOrderDto {
  @ApiProperty({ type: ShippingAddressDto })
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  @IsNotEmpty()
  shippingAddress: ShippingAddressDto;

  @ApiProperty({ enum: CHECKOUT_PAYMENT_METHODS })
  @Transform(upper)
  @IsIn(CHECKOUT_PAYMENT_METHODS)
  paymentMethod: (typeof CHECKOUT_PAYMENT_METHODS)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherCode?: string;

  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Tổng tiền (total) của tóm tắt thanh toán khách vừa xem, cùng tỉnh và mã giảm giá. Khác tổng máy chủ tính lại thì ' +
      '409 PRICE_CHANGED { expectedTotal, total, summary } và không tạo đơn. Máy chủ vẫn tự tính toàn bộ tiền.',
    example: 384000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedTotal?: number;
}

export class OrderLineDto {
  @ApiProperty({ description: 'Mã sản phẩm' })
  productId: string;

  @ApiPropertyOptional({ nullable: true, description: 'Biến thể đã đặt; null với đơn đặt trước khi có biến thể' })
  variant_id: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Tên biến thể lúc đặt (hiện "{variant_label}: …"); null với đơn cũ',
    example: '50ml',
  })
  variant_title: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Nhãn phân loại lúc đặt ("Dung tích", "Màu sắc"…); null với đơn cũ = hiện "Phân loại"',
    example: 'Dung tích',
  })
  variant_label: string | null;

  @ApiProperty()
  productNameSnapshot: string;

  @ApiPropertyOptional({ nullable: true })
  imageSnapshot: string | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ description: 'Giá bán lúc đặt' })
  priceSnapshot: number;

  @ApiProperty({ description: 'Giá gốc lúc đặt' })
  originalPriceSnapshot: number;

  @ApiProperty()
  lineTotal: number;

  @ApiPropertyOptional({ description: 'Dòng được tính giá flash sale lúc đặt; hiện nhãn "Flash sale"' })
  flash_sale?: boolean;
}

/** Người đặt, dạng frontend đang đọc ở trang nhân viên (`order.user`). */
export class OrderUserDto {
  @ApiProperty({ description: 'Mã khách hàng' })
  _id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiProperty({ example: 'customer' })
  role: string;
}

export class OrderShippingAddressDto {
  @ApiProperty()
  fullName: string;

  @ApiProperty()
  phone: string;

  @ApiProperty()
  province: string;

  @ApiProperty()
  district: string;

  @ApiProperty()
  ward: string;

  @ApiProperty()
  addressLine: string;
}

export class OrderStatusHistoryDto {
  @ApiProperty({ enum: ORDER_STATUS })
  status: ORDER_STATUS;

  @ApiProperty({ description: 'Mã khách hàng, id nhân viên hoặc SYSTEM' })
  changedBy: string;

  @ApiPropertyOptional({ nullable: true })
  reason: string | null;

  @ApiProperty()
  createdAt: string;
}

/** Một khoản tiền SePay đã ghi vào thanh toán của đơn, phần khách được xem. */
export class OrderTransferDto {
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Mã tham chiếu của ngân hàng (FT…)' })
  referenceCode: string | null;

  @ApiProperty()
  amount: number;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601; giờ giao dịch ngân hàng báo' })
  transactionDate: string | null;
}

/** Phần chung của khối thanh toán (khách và nhân viên). */
export class OrderPaymentSummaryDto {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: 'LB001430',
    description: 'Mã thanh toán (nội dung chuyển khoản); null với COD',
  })
  transferContent: string | null;

  @ApiProperty({ description: 'Tổng đã nhận' })
  paidAmount: number;

  @ApiProperty({ description: 'Số còn thiếu' })
  remaining: number;
}

/**
 * Khối thanh toán ở chi tiết đơn của khách. Chỉ khoản tiền đã ghi vào đơn mới có ở đây (khoản về sau khi đơn huỷ chưa
 * gắn vào đơn nào).
 */
export class OrderPaymentDto extends OrderPaymentSummaryDto {
  @ApiProperty({ type: [OrderTransferDto] })
  transfers: OrderTransferDto[];
}

/** Đơn hàng trả cho frontend. `_id` là mã đơn (mục 4.5 của thiết kế). */
export class OrderResponseDto {
  @ApiProperty({ description: 'Mã đơn, ví dụ DH001430' })
  _id: string;

  @ApiProperty()
  id: string;

  @ApiProperty()
  orderCode: string;

  @ApiProperty({ type: OrderUserDto })
  user: OrderUserDto;

  @ApiProperty({ type: [OrderLineDto] })
  items: OrderLineDto[];

  @ApiProperty({ type: OrderShippingAddressDto })
  shippingAddress: OrderShippingAddressDto;

  @ApiProperty()
  note: string;

  @ApiProperty({ description: 'Chuỗi rỗng khi không dùng voucher' })
  voucherCode: string;

  @ApiProperty({ description: 'Tạm tính: tổng giá gốc' })
  subtotal: number;

  @ApiProperty({ description: 'Tổng giảm giá = giảm giá sản phẩm + voucher' })
  discount: number;

  @ApiProperty()
  itemDiscount: number;

  @ApiProperty()
  voucherDiscount: number;

  @ApiProperty()
  shippingFee: number;

  @ApiProperty()
  totalAmount: number;

  @ApiProperty({ enum: PAYMENT_METHOD })
  paymentMethod: PAYMENT_METHOD;

  @ApiProperty({ enum: PAYMENT_STATUS })
  paymentStatus: PAYMENT_STATUS;

  @ApiProperty({ enum: ORDER_STATUS })
  orderStatus: ORDER_STATUS;

  @ApiPropertyOptional({ nullable: true })
  paymentFailureReason: string | null;

  @ApiProperty({
    description: 'Cần hoàn tiền tay: đơn đã nhận tiền rồi bị huỷ, hoặc khách chuyển thừa (hoàn phần thừa)',
  })
  refundRequired: boolean;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601; lúc cửa hàng ghi nhận đã hoàn tiền' })
  refundedAt: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Mã tham chiếu lệnh chuyển hoàn tiền' })
  refundReference: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Hoá đơn PDF, có sau khi nhân viên xác nhận đơn' })
  invoiceUrl: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'id nhân viên xử lý đơn' })
  handledBy: string | null;

  @ApiPropertyOptional({ nullable: true })
  paidAt: string | null;

  @ApiPropertyOptional({ nullable: true })
  cancelledAt: string | null;

  @ApiPropertyOptional({ nullable: true })
  cancelReason: string | null;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;

  @ApiPropertyOptional({ type: [OrderStatusHistoryDto], description: 'Chỉ có ở API chi tiết' })
  statusHistory?: OrderStatusHistoryDto[];
}

/** Đơn ở API chi tiết của khách: thêm khối thanh toán. */
export class OrderDetailDto extends OrderResponseDto {
  @ApiPropertyOptional({
    type: OrderPaymentDto,
    nullable: true,
    description: 'Có ở `GET /orders/:id`; null khi đơn không có bản ghi thanh toán',
  })
  payment?: OrderPaymentDto | null;
}

export class CreateOrderResponseDto {
  @ApiProperty({ type: OrderResponseDto })
  order: OrderResponseDto;

  @ApiPropertyOptional({ description: 'Có với COD: /checkout/success?orderId=<mã đơn>' })
  successUrl?: string;

  @ApiPropertyOptional({ description: 'Có với SEPAY: /checkout/payment?orderId=<mã đơn>' })
  paymentUrl?: string;
}

export class MyOrdersResponseDto {
  @ApiProperty({ type: [OrderResponseDto] })
  orders: OrderResponseDto[];
}

export class OrderDetailResponseDto {
  @ApiProperty({ type: OrderDetailDto })
  order: OrderDetailDto;
}

/** Thân của `PATCH /orders/:id/cancel`. */
export class CancelOrderDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

// ---------- Nhân viên ----------

const STAFF_FILTER_STATUSES = [
  ORDER_STATUS.PENDING_PAYMENT,
  ORDER_STATUS.PENDING_CONFIRMATION,
  ORDER_STATUS.CONFIRMED,
  ORDER_STATUS.SHIPPING,
  ORDER_STATUS.DELIVERED,
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.RETURNED,
] as const;

/** Tham số của `GET /staff/orders`. */
export class StaffOrderListQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 10, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Mã đơn, tên hoặc điện thoại người nhận, mã khách hàng' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: STAFF_FILTER_STATUSES })
  @IsOptional()
  @Transform(upper)
  @IsIn(STAFF_FILTER_STATUSES)
  orderStatus?: ORDER_STATUS;

  @ApiPropertyOptional({ enum: PAYMENT_METHOD })
  @IsOptional()
  @Transform(upper)
  @IsIn(Object.values(PAYMENT_METHOD))
  paymentMethod?: PAYMENT_METHOD;

  @ApiPropertyOptional({
    enum: PAYMENT_STATUS,
    isArray: true,
    description:
      'Một hoặc nhiều trạng thái thanh toán, cách nhau bằng dấu phẩy (hoặc lặp tham số); vd "Chưa thanh toán" = UNPAID,PENDING',
  })
  @IsOptional()
  @Transform(toUpperList)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(Object.values(PAYMENT_STATUS).length)
  @IsIn(Object.values(PAYMENT_STATUS), { each: true })
  paymentStatus?: PAYMENT_STATUS[];

  @ApiPropertyOptional({ description: 'Từ ngày (yyyy-mm-dd hoặc ISO), tính theo giờ Việt Nam' })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'Đến hết ngày (yyyy-mm-dd hoặc ISO), tính theo giờ Việt Nam' })
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional({ type: Boolean, description: 'true: chỉ đơn "Cần hoàn tiền"; false: chỉ đơn không cần hoàn' })
  @IsOptional()
  // Đọc tay chuỗi của query: `@Type(() => Boolean)` biến "false" thành true.
  @Transform(({ value }) =>
    value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
  )
  @IsBoolean()
  refundRequired?: boolean;
}

/** Số đơn theo nhóm trạng thái; `pending` gồm chờ thanh toán và chờ xác nhận, `processing` là đã xác nhận. */
export class StaffOrderStatsDto {
  @ApiProperty()
  total: number;

  @ApiProperty()
  pending: number;

  @ApiProperty()
  processing: number;

  @ApiProperty()
  shipping: number;

  @ApiProperty()
  completed: number;

  @ApiProperty()
  cancelled: number;

  @ApiProperty({ description: 'Đơn đã trả hàng (chỉ có ở dữ liệu lịch sử)' })
  returned: number;
}

export class StaffOrderListResponseDto {
  @ApiProperty({ type: [OrderResponseDto] })
  items: OrderResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;

  @ApiProperty({ type: StaffOrderStatsDto, description: 'Chỉ theo bộ lọc ngày, không theo các bộ lọc khác' })
  stats: StaffOrderStatsDto;
}

export const STAFF_SETTABLE_STATUSES = [ORDER_STATUS.SHIPPING, ORDER_STATUS.DELIVERED] as const;

/** Thân của `PATCH /staff/orders/:id/status`. Xác nhận và huỷ có đường dẫn riêng. */
export class UpdateOrderStatusDto {
  @ApiProperty({ enum: STAFF_SETTABLE_STATUSES })
  @Transform(upper)
  @IsIn(STAFF_SETTABLE_STATUSES)
  orderStatus: (typeof STAFF_SETTABLE_STATUSES)[number];
}

/** Thân của `PATCH /staff/orders/:id/cancel` và `/reject`. Thiết kế bắt buộc nhân viên nhập lý do. */
export class StaffCancelOrderDto {
  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do' })
  @MaxLength(500)
  reason: string;
}

/** Một khoản tiền SePay của đơn trên màn hình nhân viên. */
export class StaffOrderTransferDto extends OrderTransferDto {
  @ApiProperty({ description: 'Mã giao dịch bên SePay ("Mã bên cổng thanh toán")', example: '92704' })
  sepayId: string;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'MBBank' })
  gateway: string | null;

  @ApiProperty({ enum: BANK_TRANSFER_STATUSES })
  status: BankTransferStatus;

  @ApiPropertyOptional({ enum: BANK_TRANSFER_ISSUES, nullable: true })
  issue: BankTransferIssue | null;
}

/** Khối thanh toán ở chi tiết đơn của nhân viên. */
export class StaffOrderPaymentDto extends OrderPaymentSummaryDto {
  @ApiProperty({ enum: PAYMENT_METHOD })
  method: PAYMENT_METHOD;

  @ApiProperty({ enum: PAYMENT_RECORD_STATUSES, description: 'Trạng thái bản ghi thanh toán (payments.status)' })
  status: PaymentRecordStatus;

  @ApiProperty({ description: 'Số tiền phải trả' })
  amount: number;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'ISO 8601; hạn giữ hàng chờ chuyển khoản' })
  dueAt: string | null;

  @ApiProperty({ type: [StaffOrderTransferDto] })
  transfers: StaffOrderTransferDto[];
}

/**
 * Chi tiết đơn trên màn hình nhân viên: thêm thông tin hoàn tiền tay và khối thanh toán đầy đủ. Bốn trường hoàn tiền là
 * null khi đơn chưa được đánh dấu "Đã hoàn tiền" (cột refunded_at, refunded_by, refund_reference, refund_note trên orders).
 */
export class StaffOrderResponseDto extends OrderResponseDto {
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Email của nhân viên ghi nhận hoàn tiền' })
  refundedBy: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  refundNote: string | null;

  @ApiPropertyOptional({
    type: StaffOrderPaymentDto,
    nullable: true,
    description: 'Có ở `GET /staff/orders/:id` và kết quả "Đã hoàn tiền"; null khi đơn không có bản ghi thanh toán',
  })
  payment?: StaffOrderPaymentDto | null;
}

export class StaffOrderDetailResponseDto {
  @ApiProperty({ type: StaffOrderResponseDto })
  order: StaffOrderResponseDto;
}

export const REFUND_REFERENCE_MIN = 3;
export const REFUND_REFERENCE_MAX = 64;
export const REFUND_NOTE_MAX = 500;

/**
 * Thân của `PATCH /staff/orders/:id/mark-refunded` (quyền payment.reconcile): chỉ cho đơn đang có `refundRequired`.
 * Lưu mã tham chiếu, ghi chú, email nhân viên và giờ hoàn; tắt cờ; ghi lịch sử trạng thái (giữ nguyên trạng thái đơn).
 */
export class MarkRefundedDto {
  @ApiProperty({ minLength: REFUND_REFERENCE_MIN, maxLength: REFUND_REFERENCE_MAX, example: 'FT26333123456789' })
  @Transform(trim)
  @IsString()
  @MinLength(REFUND_REFERENCE_MIN, { message: 'Mã tham chiếu cần ít nhất 3 ký tự' })
  @MaxLength(REFUND_REFERENCE_MAX)
  bankReference: string;

  @ApiPropertyOptional({ maxLength: REFUND_NOTE_MAX })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(REFUND_NOTE_MAX)
  note?: string;
}
