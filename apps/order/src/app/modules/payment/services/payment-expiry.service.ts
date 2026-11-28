import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { SYSTEM_ACTOR } from '../../order/entities/order-status-history.entity';
import { OrderCancelService } from '../../order/services/order-cancel.service';
import { errorCodeOf } from '../../integration/utils/remote-call.util';
import { PaymentRepository } from '../repositories/payment.repository';
import { toOrderCode } from '../utils/transfer-matching.util';

const SCAN_INTERVAL_MS = 60_000;
const BATCH_SIZE = 50;
export const PAYMENT_EXPIRED_CANCEL_REASON = 'Quá hạn thanh toán chuyển khoản';

/**
 * Tác vụ định kỳ huỷ các đơn SEPAY quá hạn chuyển khoản (hạn lưu ở payments.due_at, tính từ `payment.holdMinutes` của
 * cài đặt cửa hàng lúc tạo đơn) bằng saga huỷ đơn:
 * đơn CANCELLED, thanh toán FAILED với lý do hết hạn, trả lượt voucher, trả tồn kho (mục 6.6).
 * Saga tự kiểm lại sau khi khoá dòng: nếu tiền vừa về thì bước huỷ từ chối (ORDER_NOT_PAYABLE) và đơn được giữ.
 */
@Injectable()
export class PaymentExpiryService {
  private readonly logger = new Logger(PaymentExpiryService.name);
  private running = false;

  constructor(
    private readonly paymentRepository: PaymentRepository,
    private readonly cancelService: OrderCancelService,
  ) {}

  @Interval(SCAN_INTERVAL_MS)
  async cancelExpired(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let cancelled = 0;
    try {
      const expired = await this.paymentRepository.findExpired(new Date(), BATCH_SIZE);
      for (const payment of expired) {
        // Nội dung chuyển khoản là mã thanh toán LB…, không phải mã đơn: đơn chưa nạp kèm thì đổi về DH… cùng chữ số.
        const orderCode = payment.order?.orderCode ?? toOrderCode(payment.transferContent);
        try {
          await this.cancelService.cancel({
            orderCode,
            actor: 'SYSTEM',
            actorId: SYSTEM_ACTOR,
            reason: PAYMENT_EXPIRED_CANCEL_REASON,
            cause: 'EXPIRED',
          });
          cancelled += 1;
          this.logger.log(`Đơn ${orderCode} quá hạn thanh toán, đã huỷ`);
        } catch (error) {
          const code = errorCodeOf(error);
          // Tiền vừa về, hoặc đơn còn trong saga đặt hàng (tác vụ khôi phục sẽ xử lý): không phải lỗi.
          if (code === ERROR_CODE.ORDER_NOT_PAYABLE || code === ERROR_CODE.ORDER_NOT_FOUND) continue;
          this.logger.error(`Huỷ đơn quá hạn ${orderCode} lỗi: ${(error as Error)?.message ?? code ?? error}`);
        }
      }
    } catch (error) {
      this.logger.error(`Quét đơn quá hạn thanh toán lỗi: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
    return cancelled;
  }
}
