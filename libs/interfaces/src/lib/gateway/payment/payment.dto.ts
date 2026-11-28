import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { PaginationDto } from '../product/product.dto';

/** Mã đơn hàng: DH + 6 chữ số trở lên. */
export const ORDER_CODE_PATTERN = /^DH\d{6,}$/i;

/** Mã đơn (DH…) hoặc mã thanh toán (LB…, nội dung chuyển khoản in trên QR): cùng các chữ số. */
export const ORDER_OR_PAYMENT_CODE_PATTERN = /^(DH|LB)\d{6,}$/i;

/**
 * Trạng thái của bản ghi thanh toán (bảng payments), khác orders.payment_status: hết hạn chuyển khoản thì ở đây là
 * EXPIRED còn trên đơn là FAILED.
 */
export const PAYMENT_RECORD_STATUSES = ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED'] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

/**
 * Trạng thái của một khoản chuyển tiền SePay báo về (bảng bank_transfers):
 * MATCHED đã gắn vào một thanh toán; UNMATCHED chưa gắn được; IGNORED không liên quan (tiền ra, tài khoản khác,
 * hoặc quản trị viên bỏ qua); RESOLVED quản trị viên đã xử lý tay (đã hoàn tiền).
 */
export const BANK_TRANSFER_STATUSES = ['MATCHED', 'UNMATCHED', 'IGNORED', 'RESOLVED'] as const;
export type BankTransferStatus = (typeof BANK_TRANSFER_STATUSES)[number];

/** Vì sao một khoản chuyển cần quản trị viên xem lại. */
export const BANK_TRANSFER_ISSUES = [
  'NO_ORDER_CODE',
  'ORDER_NOT_FOUND',
  'ORDER_CANCELLED',
  'ORDER_EXPIRED',
  'ORDER_ALREADY_PAID',
  'ORDER_NOT_PAYABLE',
  'UNDERPAID',
  'OVERPAID',
  'OUTGOING',
  'OTHER_ACCOUNT',
  'ZERO_AMOUNT',
] as const;
export type BankTransferIssue = (typeof BANK_TRANSFER_ISSUES)[number];

export const BANK_TRANSFER_ISSUE_LABELS: Record<BankTransferIssue, string> = {
  NO_ORDER_CODE: 'Nội dung chuyển khoản không có mã đơn',
  ORDER_NOT_FOUND: 'Mã đơn trong nội dung không khớp đơn nào',
  ORDER_CANCELLED: 'Tiền về sau khi đơn đã huỷ',
  ORDER_EXPIRED: 'Tiền về sau khi đơn hết hạn thanh toán',
  ORDER_ALREADY_PAID: 'Đơn đã thanh toán đủ trước đó',
  ORDER_NOT_PAYABLE: 'Đơn không chờ chuyển khoản',
  UNDERPAID: 'Chuyển thiếu, đơn còn chờ phần còn lại',
  OVERPAID: 'Chuyển thừa, cần hoàn phần thừa',
  OUTGOING: 'Giao dịch tiền ra',
  OTHER_ACCOUNT: 'Tiền vào tài khoản khác tài khoản nhận của cửa hàng',
  ZERO_AMOUNT: 'Số tiền 0',
};

/**
 * Nhãn của khoản chuyển thiếu (MATCHED/UNDERPAID), suy ra từ trạng thái đơn lúc đọc: khoản thiếu không nằm trong
 * "Cần xử lý" vì không có gì để làm trên khoản tiền; đơn đã huỷ thì phần đã nhận được hoàn bằng nút "Đã hoàn tiền" ở đơn.
 */
export const UNDERPAID_AWAITING_LABEL = 'Chờ khách chuyển nốt';
export const UNDERPAID_ORDER_CANCELLED_LABEL = 'Đơn đã huỷ, hoàn tiền ở đơn';
/** Khoản thiếu hoặc thừa đã được hoàn cùng đơn (nút "Đã hoàn tiền" ở đơn); khoản vẫn MATCHED. */
export const REFUNDED_AT_ORDER_LABEL = 'Đã hoàn tiền ở đơn';
/** Khoản thừa còn chờ hoàn: không bỏ qua được, hoàn bằng nút "Đã hoàn tiền" ở đơn. */
export const OVERPAID_REFUND_AT_ORDER_LABEL = 'Chuyển thừa, hoàn phần thừa ở đơn';

/** `GET /payments/orders/:orderCode`: thông tin để khách chuyển khoản. Frontend hỏi lại mỗi 3 giây. */
export class PaymentInfoResponseDto {
  @ApiProperty({ example: 'DH001430' })
  orderCode: string;

  @ApiProperty({ description: 'Số tiền phải trả của đơn' })
  amount: number;

  @ApiProperty({ description: 'Tổng đã nhận' })
  paidAmount: number;

  @ApiProperty({ description: 'Số còn thiếu; mã QR được tạo cho đúng số này' })
  remainingAmount: number;

  @ApiProperty({ enum: PAYMENT_METHOD })
  method: PAYMENT_METHOD;

  @ApiProperty({ enum: PAYMENT_STATUS })
  status: PAYMENT_STATUS;

  @ApiProperty({ enum: ORDER_STATUS })
  orderStatus: ORDER_STATUS;

  @ApiPropertyOptional({
    nullable: true,
    description: 'null với COD, khi đã trả đủ, hoặc khi cửa hàng chưa cấu hình tài khoản nhận',
  })
  qrUrl: string | null;

  @ApiProperty()
  bankCode: string;

  @ApiProperty()
  bankName: string;

  @ApiProperty()
  accountNumber: string;

  @ApiProperty()
  accountName: string;

  @ApiProperty({ description: 'Nội dung chuyển khoản, bằng mã đơn' })
  transferContent: string;

  @ApiPropertyOptional({ nullable: true })
  dueAt: string | null;

  @ApiPropertyOptional({ nullable: true })
  paidAt: string | null;
}

/**
 * Thân bản tin webhook của SePay (docs.sepay.vn, "Tích hợp webhooks"). Chỉ kiểm những trường order cần;
 * các trường khác được giữ nguyên trong bản tin gốc.
 */
export class SepayWebhookDto {
  @ApiProperty({ description: 'Mã giao dịch của SePay, dùng để chống ghi trùng', example: 92704 })
  @IsDefined()
  @Transform(({ value }) => (typeof value === 'number' || typeof value === 'string' ? String(value).trim() : value))
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'id không hợp lệ' })
  id: string;

  @ApiPropertyOptional({ example: 'MBBank' })
  @IsOptional()
  @IsString()
  gateway?: string | null;

  @ApiPropertyOptional({ example: '2026-11-26 10:15:00' })
  @IsOptional()
  @IsString()
  transactionDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountNumber?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  subAccount?: string | null;

  @ApiPropertyOptional({ description: 'Mã thanh toán SePay tự nhận diện' })
  @IsOptional()
  @IsString()
  code?: string | null;

  @ApiPropertyOptional({ example: 'DH001430 thanh toan don hang' })
  @IsOptional()
  @IsString()
  content?: string | null;

  @ApiPropertyOptional({ enum: ['in', 'out'], default: 'in', description: 'Thiếu thì coi là tiền vào' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(['in', 'out'])
  transferType?: 'in' | 'out';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({ example: 255000 })
  @IsNumber()
  @Min(0)
  transferAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  accumulated?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referenceCode?: string | null;
}

// ---------- Đối soát (quản trị) ----------

/**
 * NEEDS_REVIEW: khoản chưa khớp, và khoản thừa tiền chưa hoàn; AWAITING_BALANCE: khoản chuyển thiếu của đơn còn chờ
 * khách chuyển nốt (không phải việc của quản trị viên).
 */
export const RECONCILE_LIST_FILTERS = ['NEEDS_REVIEW', 'AWAITING_BALANCE', ...BANK_TRANSFER_STATUSES, 'ALL'] as const;
export type ReconcileListFilter = (typeof RECONCILE_LIST_FILTERS)[number];

export class UnmatchedTransferQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: RECONCILE_LIST_FILTERS,
    default: 'NEEDS_REVIEW',
    description:
      'NEEDS_REVIEW (mặc định): khoản chưa khớp và khoản thừa tiền chưa hoàn; AWAITING_BALANCE: khoản chuyển thiếu của ' +
      'đơn còn chờ khách chuyển nốt',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsIn(RECONCILE_LIST_FILTERS)
  status?: ReconcileListFilter;
}

export class BankTransferResponseDto {
  @ApiProperty({ description: 'Khoá chính, dạng chuỗi' })
  _id: string;

  @ApiProperty()
  sepayId: string;

  @ApiPropertyOptional({ nullable: true })
  gateway: string | null;

  @ApiPropertyOptional({ nullable: true })
  accountNumber: string | null;

  @ApiPropertyOptional({ nullable: true })
  content: string | null;

  @ApiPropertyOptional({ nullable: true })
  code: string | null;

  @ApiProperty()
  transferType: string;

  @ApiProperty()
  transferAmount: number;

  @ApiPropertyOptional({ nullable: true })
  referenceCode: string | null;

  @ApiPropertyOptional({ nullable: true })
  transactionDate: string | null;

  @ApiProperty({ enum: BANK_TRANSFER_STATUSES })
  status: BankTransferStatus;

  @ApiPropertyOptional({ enum: BANK_TRANSFER_ISSUES, nullable: true })
  issue: BankTransferIssue | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Nhãn lý do. Khoản chuyển thiếu, khoản thừa: suy ra từ đơn lúc đọc ("Chờ khách chuyển nốt", "Đơn đã huỷ, hoàn ' +
      'tiền ở đơn", "Đã hoàn tiền ở đơn")',
  })
  issueLabel: string | null;

  @ApiProperty({ description: 'Số tiền thừa phải hoàn (issue = OVERPAID)' })
  excessAmount: number;

  @ApiPropertyOptional({ nullable: true, description: 'Đơn mà khoản chuyển đã được gắn vào' })
  orderCode: string | null;

  @ApiPropertyOptional({ enum: ORDER_STATUS, nullable: true, description: 'Trạng thái hiện tại của đơn đã gắn' })
  orderStatus: ORDER_STATUS | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Boolean,
    description: 'Đơn đã gắn đang cần hoàn tiền (hoàn bằng nút "Đã hoàn tiền" ở chi tiết đơn)',
  })
  orderRefundRequired: boolean | null;

  @ApiProperty({
    description:
      'Có thao tác nào trên khoản này không: frontend bật nút "Xử lý" theo cờ này (không tự suy từ status/issue)',
  })
  canResolve: boolean;

  @ApiProperty({
    enum: ['MATCH', 'IGNORE', 'REFUNDED'],
    isArray: true,
    description: 'Thao tác hợp lệ cho khoản này; rỗng khi canResolve = false',
  })
  actions: ResolveAction[];

  @ApiProperty({
    description:
      'Khoản này được hoàn bằng nút "Đã hoàn tiền" ở chi tiết đơn `orderCode` (khoản thừa chưa hoàn, khoản thiếu của ' +
      'đơn đã huỷ): frontend hiện nút "Mở đơn" thay cho "Xử lý"',
  })
  refundAtOrder: boolean;

  @ApiPropertyOptional({ nullable: true })
  resolvedBy: string | null;

  @ApiPropertyOptional({ nullable: true })
  resolvedNote: string | null;

  @ApiPropertyOptional({ nullable: true })
  resolvedAt: string | null;

  @ApiProperty()
  createdAt: string;
}

export class UnmatchedTransferListResponseDto {
  @ApiProperty({ type: [BankTransferResponseDto] })
  items: BankTransferResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;
}

export const RESOLVE_ACTIONS = ['MATCH', 'IGNORE', 'REFUNDED'] as const;
export type ResolveAction = (typeof RESOLVE_ACTIONS)[number];

/** Thân của `POST /admin/payments/unmatched/:id/resolve`. */
export class ResolveUnmatchedTransferDto {
  @ApiProperty({ enum: RESOLVE_ACTIONS, description: 'MATCH: gắn vào đơn; IGNORE: bỏ qua; REFUNDED: đã hoàn tiền tay' })
  @IsIn(RESOLVE_ACTIONS)
  action: ResolveAction;

  @ApiPropertyOptional({
    description: 'Bắt buộc khi action = MATCH: mã đơn (DH…) hoặc mã thanh toán (LB…)',
    example: 'DH001430',
  })
  @ValidateIf((dto: ResolveUnmatchedTransferDto) => dto.action === 'MATCH' || dto.orderCode !== undefined)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(ORDER_OR_PAYMENT_CODE_PATTERN, { message: 'orderCode phải có dạng DH000001 hoặc LB000001' })
  orderCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ResolveUnmatchedTransferResponseDto {
  @ApiProperty({ type: BankTransferResponseDto })
  transfer: BankTransferResponseDto;
}
