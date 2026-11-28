import { normalizeReviewInput, parsePurchaseAnswer, reviewEligibility } from './review.util';

describe('normalizeReviewInput', () => {
  it('nhận số sao 1 đến 5 và cắt khoảng trắng hai đầu nhận xét', () => {
    expect(normalizeReviewInput({ rating: 5, comment: '  Dùng rất thích \n' })).toEqual({
      value: { rating: 5, comment: 'Dùng rất thích' },
      errors: [],
    });
  });

  it('không có nhận xét thì lưu chuỗi rỗng', () => {
    expect(normalizeReviewInput({ rating: 1 }).value).toEqual({ rating: 1, comment: '' });
    expect(normalizeReviewInput({ rating: 3, comment: null }).value.comment).toBe('');
  });

  it.each([0, 6, 4.5, '5', null, undefined])('từ chối số sao %p', (rating) => {
    expect(normalizeReviewInput({ rating, comment: 'ok' }).errors).toHaveLength(1);
  });

  it('từ chối nhận xét dài quá 1.000 ký tự hoặc không phải chuỗi', () => {
    expect(normalizeReviewInput({ rating: 5, comment: 'a'.repeat(1000) }).errors).toEqual([]);
    expect(normalizeReviewInput({ rating: 5, comment: 'a'.repeat(1001) }).errors).toHaveLength(1);
    expect(normalizeReviewInput({ rating: 5, comment: 123 }).errors).toHaveLength(1);
  });

  it('thân request không phải object thì báo lỗi', () => {
    expect(normalizeReviewInput(null).errors.length).toBeGreaterThan(0);
  });
});

describe('parsePurchaseAnswer', () => {
  it('hiểu câu trả lời dạng object của dịch vụ order', () => {
    expect(parsePurchaseAnswer({ purchased: true, orderCode: 'DH000012' })).toEqual({
      status: 'PURCHASED',
      orderCode: 'DH000012',
    });
    expect(parsePurchaseAnswer({ purchased: false, orderCode: null })).toEqual({ status: 'NOT_PURCHASED' });
  });

  it('hiểu cả các dạng rút gọn: boolean, hasPurchased', () => {
    expect(parsePurchaseAnswer(true)).toEqual({ status: 'PURCHASED', orderCode: null });
    expect(parsePurchaseAnswer(false)).toEqual({ status: 'NOT_PURCHASED' });
    expect(parsePurchaseAnswer({ hasPurchased: true })).toEqual({ status: 'PURCHASED', orderCode: null });
  });

  it('câu trả lời không hiểu được thì coi là chưa biết, không coi là chưa mua', () => {
    expect(parsePurchaseAnswer(undefined)).toEqual({ status: 'UNKNOWN' });
    expect(parsePurchaseAnswer({})).toEqual({ status: 'UNKNOWN' });
    expect(parsePurchaseAnswer('yes')).toEqual({ status: 'UNKNOWN' });
  });
});

describe('reviewEligibility', () => {
  const customer = { isAuthenticated: true, customerCode: 'KH0001' };

  it('khách chưa đăng nhập: AUTH_REQUIRED', () => {
    expect(reviewEligibility({ isAuthenticated: false, customerCode: null }, false, { status: 'UNKNOWN' })).toEqual({
      canReview: false,
      reason: 'AUTH_REQUIRED',
    });
  });

  it('tài khoản quản trị, nhân viên: CUSTOMER_REQUIRED', () => {
    expect(reviewEligibility({ isAuthenticated: true, customerCode: null }, false, { status: 'UNKNOWN' })).toEqual({
      canReview: false,
      reason: 'CUSTOMER_REQUIRED',
    });
  });

  it('đã đánh giá rồi: REVIEW_ALREADY_EXISTS, kể cả khi đã mua', () => {
    expect(reviewEligibility(customer, true, { status: 'PURCHASED', orderCode: 'DH000001' })).toEqual({
      canReview: false,
      reason: 'REVIEW_ALREADY_EXISTS',
    });
  });

  it('chưa có đơn đã giao chứa sản phẩm: REVIEW_PURCHASE_REQUIRED', () => {
    expect(reviewEligibility(customer, false, { status: 'NOT_PURCHASED' })).toEqual({
      canReview: false,
      reason: 'REVIEW_PURCHASE_REQUIRED',
    });
  });

  it('đã mua và chưa đánh giá: được đánh giá', () => {
    expect(reviewEligibility(customer, false, { status: 'PURCHASED', orderCode: null })).toEqual({
      canReview: true,
      reason: null,
    });
  });

  it('không hỏi được dịch vụ order: vẫn cho mở form, lúc gửi sẽ kiểm tra lại', () => {
    expect(reviewEligibility(customer, false, { status: 'UNKNOWN' })).toEqual({ canReview: true, reason: null });
  });
});
