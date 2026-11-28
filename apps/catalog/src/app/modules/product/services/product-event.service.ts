import { Injectable, Logger } from '@nestjs/common';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import {
  ProductSyncPageTcpRequest,
  ProductSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { KafkaService } from '@common/kafka/kafka.service';
import { toProductUpsertedEvent } from '../mappers/product-event.mapper';
import { ProductRepository } from '../repositories/product.repository';
import { CategoryService } from './category.service';

/**
 * Phát `product-upserted` cho ai-bridge (đồng bộ bảng products của chatbot, mục 6.13 của tài liệu thiết kế).
 * Chỉ gọi SAU KHI transaction đã commit: sự kiện được dựng từ dữ liệu đọc lại trong database nên luôn là trạng thái
 * đã lưu. Phát lỗi không làm hỏng nghiệp vụ; dữ liệu gốc vẫn đúng.
 */
const SYNC_PAGE_DEFAULT = 200;
const SYNC_PAGE_MAX = 500;
/** products.id là bigint dạng chuỗi số; giá trị khác bị bỏ để không lọt vào câu truy vấn. */
const NUMERIC_ID = /^\d{1,19}$/;
const PRODUCT_CODE = /^SP\d{6,}$/;

@Injectable()
export class ProductEventService {
  private readonly logger = new Logger(ProductEventService.name);

  constructor(
    private readonly productRepository: ProductRepository,
    private readonly categoryService: CategoryService,
    private readonly kafkaService: KafkaService,
  ) {}

  /** Không chờ và không ném lỗi, để bên gọi trả lời ngay cả khi Kafka chậm hoặc đang tắt. */
  emitUpserted(productIds: string[]): void {
    if (productIds.length === 0) return;

    this.send(productIds).catch((error: Error) =>
      this.logger.error(`Không phát được product-upserted cho ${productIds.length} sản phẩm: ${error.message}`),
    );
  }

  /**
   * Một trang sản phẩm ở đúng dạng sự kiện product-upserted (cùng bộ dựng với lúc phát), để ai-bridge đồng bộ lại toàn bộ
   * sang chatbot mà không phát lại Kafka (Task 3.3), hoặc đọc lại vài mã trước khi ghi lại một sự kiện đã lỗi.
   */
  async getSyncPage(request: ProductSyncPageTcpRequest): Promise<ProductSyncPageTcpResponse> {
    const codes = Array.isArray(request?.codes)
      ? request.codes
          .map(String)
          .filter((code) => PRODUCT_CODE.test(code))
          .slice(0, SYNC_PAGE_MAX)
      : null;
    const limit =
      Number.isInteger(request?.limit) && (request.limit as number) > 0
        ? Math.min(request.limit as number, SYNC_PAGE_MAX)
        : SYNC_PAGE_DEFAULT;
    const afterId = request?.afterId && NUMERIC_ID.test(String(request.afterId)) ? String(request.afterId) : null;

    const ids = codes
      ? await this.productRepository.findIdsByCodes(codes)
      : await this.productRepository.findIdsAfter(afterId, limit);
    if (ids.length === 0) return { items: [], nextAfterId: null };

    const [products, index] = await Promise.all([
      this.productRepository.findByIds(ids),
      this.categoryService.getIndex(),
    ]);
    // findByIds không giữ thứ tự: sắp lại theo khoá để trang sau bắt đầu đúng chỗ.
    products.sort((a, b) => Number(a.id) - Number(b.id));
    return {
      items: products.map((product) => toProductUpsertedEvent(product, index.chainOf(product.categoryId))),
      nextAfterId: !codes && ids.length === limit ? ids[ids.length - 1] : null,
    };
  }

  private async send(productIds: string[]): Promise<void> {
    const [products, index] = await Promise.all([
      this.productRepository.findByIds(productIds),
      this.categoryService.getIndex(),
    ]);

    await Promise.all(
      products.map((product) =>
        // Khoá phân vùng là mã SP để các lần đổi của cùng một sản phẩm tới bên nhận đúng thứ tự.
        this.kafkaService.emit(
          KAFKA_TOPIC.PRODUCT_UPSERTED,
          toProductUpsertedEvent(product, index.chainOf(product.categoryId)),
          product.code,
        ),
      ),
    );
  }
}
