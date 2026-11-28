import { ReviewEligibilityDto } from '@common/interfaces/gateway/review/review.dto';
import { ReviewViewer } from '@common/interfaces/tcp/review';

export const MAX_COMMENT_LENGTH = 1000;

/** Kết quả kiểm tra "khách đã nhận sản phẩm này chưa". UNKNOWN: chưa hỏi được nơi giữ dữ liệu đơn hàng. */
export type PurchaseCheck =
  { status: 'PURCHASED'; orderCode: string | null } | { status: 'NOT_PURCHASED' } | { status: 'UNKNOWN' };

export interface NormalizedReviewInput {
  rating: number;
  comment: string;
}

/** Số sao và nhận xét khách gửi -> giá trị để lưu và danh sách lỗi (rỗng khi hợp lệ). */
export const normalizeReviewInput = (payload: unknown): { value: NormalizedReviewInput; errors: string[] } => {
  if (typeof payload !== 'object' || payload === null) {
    return { value: { rating: 0, comment: '' }, errors: ['payload: phải là một đối tượng JSON'] };
  }
  const input = payload as Record<string, unknown>;
  const errors: string[] = [];

  const rating = input['rating'];
  const validRating = typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5;
  if (!validRating) errors.push('rating: số sao phải là số nguyên từ 1 đến 5');

  const rawComment = input['comment'];
  let comment = '';
  if (rawComment !== undefined && rawComment !== null) {
    if (typeof rawComment !== 'string') errors.push('comment: nhận xét phải là chuỗi');
    else {
      comment = rawComment.normalize('NFC').trim();
      if (comment.length > MAX_COMMENT_LENGTH) errors.push(`comment: nhận xét tối đa ${MAX_COMMENT_LENGTH} ký tự`);
    }
  }

  return { value: { rating: validRating ? (rating as number) : 0, comment }, errors };
};

/**
 * Đọc câu trả lời của order.has_purchased_product. Kiểu trả về chưa được chốt trong hợp đồng nên nhận cả
 * `{ purchased, orderCode }`, `{ hasPurchased }` và boolean; dạng khác thì coi là CHƯA BIẾT chứ không coi là chưa mua.
 */
export const parsePurchaseAnswer = (data: unknown): PurchaseCheck => {
  let purchased: unknown = data;
  let orderCode: string | null = null;

  if (typeof data === 'object' && data !== null) {
    const answer = data as Record<string, unknown>;
    purchased = answer['purchased'] ?? answer['hasPurchased'];
    orderCode = typeof answer['orderCode'] === 'string' && answer['orderCode'] ? answer['orderCode'] : null;
  }

  if (purchased === true) return { status: 'PURCHASED', orderCode };
  if (purchased === false) return { status: 'NOT_PURCHASED' };
  return { status: 'UNKNOWN' };
};

/**
 * Người đang xem có được viết đánh giá không, và nếu không thì vì sao (mục 6.7 của tài liệu thiết kế).
 * Khi chưa hỏi được việc mua hàng (UNKNOWN) vẫn cho mở form: lúc gửi đánh giá hệ thống kiểm tra lại và từ chối nếu
 * vẫn chưa xác nhận được, còn danh sách đánh giá thì không nên hỏng theo.
 */
export const reviewEligibility = (
  viewer: ReviewViewer,
  alreadyReviewed: boolean,
  purchase: PurchaseCheck,
): ReviewEligibilityDto => {
  if (!viewer.isAuthenticated) return { canReview: false, reason: 'AUTH_REQUIRED' };
  if (!viewer.customerCode) return { canReview: false, reason: 'CUSTOMER_REQUIRED' };
  if (alreadyReviewed) return { canReview: false, reason: 'REVIEW_ALREADY_EXISTS' };
  if (purchase.status === 'NOT_PURCHASED') return { canReview: false, reason: 'REVIEW_PURCHASE_REQUIRED' };
  return { canReview: true, reason: null };
};
