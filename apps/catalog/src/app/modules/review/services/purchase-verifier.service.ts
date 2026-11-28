import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { Repository } from 'typeorm';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { HasPurchasedProductTcpRequest, HasPurchasedProductTcpResponse } from '@common/interfaces/tcp/order';
import { getProcessId } from '@common/utils/string.util';
import { RESERVATION_STATUS, StockReservation } from '../../stock/entities/stock-reservation.entity';
import { parsePurchaseAnswer, PurchaseCheck } from '../utils/review.util';

/** Trang sản phẩm chờ câu trả lời này; quá lâu thì coi như chưa hỏi được thay vì treo cả trang. */
const ORDER_TIMEOUT_MS = 3000;

/**
 * Trả lời "khách này đã nhận sản phẩm này qua một đơn ĐÃ GIAO chưa".
 *
 * Bước 1, dữ liệu của chính catalog (mục 6.7 của tài liệu thiết kế): một bản ghi giữ hàng đã chốt (COMMITTED) của
 * khách cho sản phẩm. Bước 2, khi bước 1 không thấy: hỏi dịch vụ order. Cần bước 2 vì 1.429 đơn lịch sử nạp từ dữ liệu
 * của chatbot chỉ nằm trong order_db, chúng chưa từng đi qua việc giữ hàng của catalog.
 */
@Injectable()
export class PurchaseVerifierService {
  private readonly logger = new Logger(PurchaseVerifierService.name);

  constructor(
    @InjectRepository(StockReservation) private readonly reservations: Repository<StockReservation>,
    @Inject(TCP_SERVICES.ORDER_SERVICE) private readonly orderClient: TcpClient,
  ) {}

  async check(customerCode: string, product: { id: string; code: string }): Promise<PurchaseCheck> {
    const committed = await this.reservations.findOne({
      where: { customerCode, productId: product.id, status: RESERVATION_STATUS.COMMITTED },
      order: { updatedAt: 'DESC' },
      select: { id: true, orderCode: true },
    });
    if (committed) return { status: 'PURCHASED', orderCode: committed.orderCode };

    return this.askOrder(customerCode, product.code);
  }

  /** Lỗi kết nối, quá giờ hay order chưa có thông điệp này đều cho kết quả UNKNOWN; bên gọi quyết định xử lý. */
  private async askOrder(customerCode: string, productCode: string): Promise<PurchaseCheck> {
    try {
      const response = await firstValueFrom(
        this.orderClient
          .send<HasPurchasedProductTcpResponse, HasPurchasedProductTcpRequest>(
            TCP_REQUEST_MESSAGE.ORDER.HAS_PURCHASED_PRODUCT,
            { data: { customerCode, productCode }, processId: getProcessId('catalog') },
          )
          .pipe(timeout(ORDER_TIMEOUT_MS)),
      );
      return parsePurchaseAnswer(response?.data);
    } catch (error) {
      // Lỗi kết nối TCP có `message` rỗng, chỉ có `code` (ECONNREFUSED); quá giờ thì có `name` = TimeoutError.
      const { message, code, name } = (error ?? {}) as { message?: string; code?: string; name?: string };
      const reason = message || code || name || JSON.stringify(error);
      this.logger.warn(`Không hỏi được order về việc mua ${productCode} của ${customerCode}: ${reason}`);
      return { status: 'UNKNOWN' };
    }
  }
}
