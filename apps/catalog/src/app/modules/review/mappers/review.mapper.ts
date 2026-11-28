import { ReviewResponseDto } from '@common/interfaces/gateway/review/review.dto';
import { Review } from '../entities/review.entity';

/** Entity -> DTO công khai. Cố ý chỉ đưa tên người đánh giá; mã khách, mã đơn là dữ liệu nội bộ. */
export const toReviewResponse = (review: Review): ReviewResponseDto => ({
  _id: review.id,
  userName: review.customerName,
  rating: review.rating,
  comment: review.comment,
  verifiedPurchase: review.verifiedPurchase,
  createdAt: review.createdAt.toISOString(),
});
