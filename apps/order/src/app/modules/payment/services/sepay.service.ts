import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { buildSepayQrUrl, paymentDueAt } from '../utils/sepay-qr.util';

export interface ReceivingAccount {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

/** Thông tin chuyển khoản SePay: tài khoản nhận, ảnh QR, hạn thanh toán. Đọc các biến `PAYMENT_*`. */
@Injectable()
export class SepayService implements OnModuleInit {
  private readonly logger = new Logger(SepayService.name);
  readonly account: ReceivingAccount;
  readonly holdMinutes: number;

  constructor(configService: ConfigService) {
    this.account = {
      bankCode: configService.get<string>('PAYMENT_CONFIG.BANK_CODE') ?? '',
      bankName: configService.get<string>('PAYMENT_CONFIG.BANK_NAME') ?? '',
      accountNumber: configService.get<string>('PAYMENT_CONFIG.ACCOUNT_NUMBER') ?? '',
      accountName: configService.get<string>('PAYMENT_CONFIG.ACCOUNT_NAME') ?? '',
    };
    this.holdMinutes = configService.get<number>('PAYMENT_CONFIG.HOLD_MINUTES') ?? 30;
  }

  onModuleInit(): void {
    if (!this.account.accountNumber) {
      this.logger.warn(
        'PAYMENT_ACCOUNT_NUMBER chưa được cấu hình: đơn SEPAY không có ảnh QR và webhook không lọc theo tài khoản nhận',
      );
    }
  }

  /** Ảnh QR cho một số tiền với nội dung chuyển khoản là mã đơn. */
  qrUrl(amount: number, transferContent: string): string | null {
    return buildSepayQrUrl({
      accountNumber: this.account.accountNumber,
      bankCode: this.account.bankCode,
      amount,
      content: transferContent,
    });
  }

  dueAt(from: Date): Date {
    return paymentDueAt(from, this.holdMinutes);
  }

  /**
   * Tiền có vào đúng tài khoản nhận của cửa hàng không. Chưa cấu hình tài khoản thì không lọc
   * (webhook đã được xác thực bằng chữ ký nên vẫn là bản tin của SePay).
   */
  isReceivingAccount(accountNumber: string | null | undefined): boolean {
    if (!this.account.accountNumber) return true;
    return (accountNumber ?? '').replace(/\s+/g, '') === this.account.accountNumber;
  }
}
