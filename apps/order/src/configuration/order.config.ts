import { IsInt, IsString, Min } from 'class-validator';

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** Các thông số vận hành riêng của dịch vụ order. Biến nào thiếu thì dùng giá trị mặc định. */
export class OrderConfiguration {
  /** Thời hạn chờ một lời gọi TCP sang catalog, media (mili giây). Biến `ORDER_REMOTE_TIMEOUT_MS`. */
  @IsInt()
  @Min(1)
  REMOTE_TIMEOUT_MS: number;

  /** Thời hạn chờ pdf-generator dựng hoá đơn; dựng PDF bằng trình duyệt nên lâu hơn. Biến `ORDER_INVOICE_TIMEOUT_MS`. */
  @IsInt()
  @Min(1)
  INVOICE_TIMEOUT_MS: number;

  /** Saga không có tiến triển quá số phút này thì tác vụ khôi phục xử lý tiếp. Biến `ORDER_SAGA_STALE_MINUTES`. */
  @IsInt()
  @Min(1)
  SAGA_STALE_MINUTES: number;

  /** Số ngày giữ giỏ của khách vãng lai. Biến `GUEST_CART_TTL_DAYS`. */
  @IsInt()
  @Min(1)
  GUEST_CART_TTL_DAYS: number;

  constructor() {
    this.REMOTE_TIMEOUT_MS = positiveInt(process.env['ORDER_REMOTE_TIMEOUT_MS'], 5_000);
    this.INVOICE_TIMEOUT_MS = positiveInt(process.env['ORDER_INVOICE_TIMEOUT_MS'], 20_000);
    this.SAGA_STALE_MINUTES = positiveInt(process.env['ORDER_SAGA_STALE_MINUTES'], 5);
    this.GUEST_CART_TTL_DAYS = positiveInt(process.env['GUEST_CART_TTL_DAYS'], 30);
  }
}

/** Tài khoản nhận tiền và thời gian giữ đơn chờ chuyển khoản (mục 9 của tài liệu thiết kế). */
export class PaymentConfiguration {
  /** Mã ngân hàng theo danh sách của SePay/VietQR, ví dụ MBBank. */
  @IsString()
  BANK_CODE: string;

  @IsString()
  BANK_NAME: string;

  /** Để trống khi chưa cấu hình: đơn SEPAY vẫn tạo được nhưng không có ảnh QR và không lọc theo tài khoản nhận. */
  @IsString()
  ACCOUNT_NUMBER: string;

  @IsString()
  ACCOUNT_NAME: string;

  /** Số phút giữ đơn chờ chuyển khoản trước khi tự huỷ. */
  @IsInt()
  @Min(1)
  HOLD_MINUTES: number;

  constructor() {
    this.BANK_CODE = process.env['PAYMENT_BANK_CODE'] || 'MBBank';
    this.BANK_NAME = process.env['PAYMENT_BANK_NAME'] || 'MB Bank';
    this.ACCOUNT_NUMBER = (process.env['PAYMENT_ACCOUNT_NUMBER'] || '').trim();
    this.ACCOUNT_NAME = (process.env['PAYMENT_ACCOUNT_NAME'] || '').trim();
    this.HOLD_MINUTES = positiveInt(process.env['PAYMENT_HOLD_MINUTES'], 30);
  }
}
