import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  CreateReviewResponseDto,
  ReviewListResponseDto,
  ReviewSummaryDto,
} from '@common/interfaces/gateway/review/review.dto';
import { ReviewCreateTcpRequest, ReviewListTcpRequest, ReviewViewer } from '@common/interfaces/tcp/review';
import { rpcError } from '@common/utils/rpc.util';
import { Product } from '../../product/entities/product.entity';
import { ProductEventService } from '../../product/services/product-event.service';
import { clampLimit, clampPage, toPagination } from '../../product/utils/product-query.util';
import { Review } from '../entities/review.entity';
import { toReviewResponse } from '../mappers/review.mapper';
import { normalizeReviewInput, PurchaseCheck, reviewEligibility } from '../utils/review.util';
import { PurchaseVerifierService } from './purchase-verifier.service';

/** Frontend không gửi tham số phân trang; trả một lần 100 đánh giá mới nhất là đủ cho trang sản phẩm. */
const DEFAULT_PAGE_SIZE = 100;
const MAX_NAME_LENGTH = 160;
const FALLBACK_NAME = 'Khách hàng';

const normalizeViewer = (viewer: ReviewViewer | undefined): ReviewViewer => {
  const customerCode = typeof viewer?.customerCode === 'string' ? viewer.customerCode.trim().toUpperCase() : '';
  return { isAuthenticated: viewer?.isAuthenticated === true, customerCode: customerCode || null };
};

/** Đánh giá sản phẩm (mục 6.7 của tài liệu thiết kế). */
@Injectable()
export class ReviewService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Review) private readonly reviews: Repository<Review>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly purchaseVerifier: PurchaseVerifierService,
    private readonly productEvents: ProductEventService,
  ) {}

  async getByProduct(request: ReviewListTcpRequest): Promise<ReviewListResponseDto> {
    const product = await this.findActiveProduct(request?.productCode);
    const viewer = normalizeViewer(request?.viewer);
    const page = clampPage(request?.page);
    const limit = clampLimit(request?.limit ?? DEFAULT_PAGE_SIZE);

    const [[items, total], eligibility] = await Promise.all([
      this.reviews.findAndCount({
        where: { productId: product.id },
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.eligibilityOf(viewer, product),
    ]);

    return {
      items: items.map(toReviewResponse),
      eligibility,
      summary: { rating: product.ratingAvg, reviewCount: product.reviewCount },
      pagination: toPagination(page, limit, total),
    };
  }

  async create(request: ReviewCreateTcpRequest): Promise<CreateReviewResponseDto> {
    const viewer = normalizeViewer(request?.viewer);
    if (!viewer.isAuthenticated) throw rpcError(ERROR_CODE.AUTH_REQUIRED, HttpStatus.UNAUTHORIZED);
    if (!viewer.customerCode) throw rpcError(ERROR_CODE.CUSTOMER_REQUIRED, HttpStatus.FORBIDDEN);
    const customerCode = viewer.customerCode;

    const { value, errors } = normalizeReviewInput({ rating: request?.rating, comment: request?.comment });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    const product = await this.findActiveProduct(request?.productCode);
    if (await this.reviews.existsBy({ productId: product.id, customerCode })) {
      throw rpcError(ERROR_CODE.REVIEW_ALREADY_EXISTS, HttpStatus.CONFLICT);
    }

    const purchase = await this.purchaseVerifier.check(customerCode, product);
    // Không hỏi được nơi giữ dữ liệu đơn hàng thì KHÔNG được kết luận "chưa mua": báo dịch vụ tạm gián đoạn để khách thử lại.
    if (purchase.status === 'UNKNOWN') throw rpcError(ERROR_CODE.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    if (purchase.status === 'NOT_PURCHASED') {
      throw rpcError(ERROR_CODE.REVIEW_PURCHASE_REQUIRED, HttpStatus.FORBIDDEN);
    }

    const name = String(request?.customerName ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_NAME_LENGTH);
    const { reviewId, summary } = await this.saveInTransaction({
      productId: product.id,
      customerCode,
      orderCode: purchase.orderCode,
      customerName: name || FALLBACK_NAME,
      rating: value.rating,
      comment: value.comment,
      verifiedPurchase: true,
    });
    // Sau commit: điểm trung bình và số đánh giá mới sang chatbot (ai-bridge). Không chờ, lỗi phát không làm hỏng đánh giá.
    this.productEvents.emitUpserted([product.id]);

    const review = await this.reviews.findOneByOrFail({ id: reviewId });
    return { review: toReviewResponse(review), summary };
  }

  /**
   * Lưu đánh giá và tính lại điểm trung bình, số lượt của sản phẩm trong MỘT transaction (mục 7.7 của tài liệu thiết kế).
   * Khoá dòng sản phẩm trước: hai đánh giá gửi cùng lúc cho một sản phẩm được xử lý lần lượt, nên lần kiểm tra trùng bên
   * trong transaction là chắc chắn và số tổng không bị tính trên dữ liệu cũ.
   */
  private async saveInTransaction(review: Partial<Review>): Promise<{ reviewId: string; summary: ReviewSummaryDto }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      await queryRunner.manager.findOneOrFail(Product, {
        where: { id: review.productId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });

      const duplicated = await queryRunner.manager.existsBy(Review, {
        productId: review.productId,
        customerCode: review.customerCode,
      });
      if (duplicated) throw rpcError(ERROR_CODE.REVIEW_ALREADY_EXISTS, HttpStatus.CONFLICT);

      const inserted = await queryRunner.manager.insert(Review, review);
      // Gộp đánh giá viết trên web với điểm, số lượt có từ trước (imported_*, dữ liệu nguồn): trung bình có trọng số.
      const totals = await queryRunner.query(
        `UPDATE products p
            SET rating_avg = CASE WHEN p.imported_review_count + totals.count = 0 THEN 0
                                  ELSE round((p.imported_rating_avg * p.imported_review_count + totals.total)
                                             / (p.imported_review_count + totals.count), 1) END,
                review_count = p.imported_review_count + totals.count,
                updated_at = now()
           FROM (SELECT coalesce(sum(rating), 0) AS total, count(*)::int AS count
                   FROM reviews WHERE product_id = $1) AS totals
          WHERE p.id = $1
        RETURNING p.rating_avg AS rating, p.review_count AS count`,
        [review.productId],
        true,
      );

      await queryRunner.commitTransaction();
      const [row] = totals.records as { rating: string; count: number }[];
      return {
        reviewId: String(inserted.identifiers[0]['id']),
        summary: { rating: Number(row.rating), reviewCount: Number(row.count) },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  private async eligibilityOf(viewer: ReviewViewer, product: Product) {
    // Khách vãng lai và tài khoản không phải khách hàng: đã biết kết quả, không cần truy vấn gì thêm.
    if (!viewer.isAuthenticated || !viewer.customerCode) return reviewEligibility(viewer, false, { status: 'UNKNOWN' });

    const alreadyReviewed = await this.reviews.existsBy({ productId: product.id, customerCode: viewer.customerCode });
    const purchase: PurchaseCheck = alreadyReviewed
      ? { status: 'UNKNOWN' }
      : await this.purchaseVerifier.check(viewer.customerCode, product);
    return reviewEligibility(viewer, alreadyReviewed, purchase);
  }

  /** Sản phẩm đang bán theo mã hoặc slug; đánh giá của sản phẩm đã ẩn không hiện ra ngoài. */
  private async findActiveProduct(codeOrSlug: unknown): Promise<Product> {
    const key = typeof codeOrSlug === 'string' ? codeOrSlug.trim() : '';
    const product = key
      ? await this.products.findOne({
          where: [
            { code: key.toUpperCase(), isActive: true },
            { slug: key.toLowerCase(), isActive: true },
          ],
          select: { id: true, code: true, ratingAvg: true, reviewCount: true },
        })
      : null;
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
    return product;
  }
}
