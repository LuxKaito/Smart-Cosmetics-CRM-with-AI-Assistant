import { Review } from '../entities/review.entity';
import { toReviewResponse } from './review.mapper';

describe('toReviewResponse', () => {
  const review = Object.assign(new Review(), {
    id: '15',
    productId: '10',
    customerCode: 'KH0001',
    orderCode: 'DH000012',
    customerName: 'Nguyễn Mai My',
    rating: 5,
    comment: 'Dùng rất thích',
    verifiedPurchase: true,
    createdAt: new Date('2026-11-27T03:00:00.000Z'),
  });

  it('trả tên trường như frontend đọc và thời gian dạng ISO', () => {
    expect(toReviewResponse(review)).toEqual({
      _id: '15',
      userName: 'Nguyễn Mai My',
      rating: 5,
      comment: 'Dùng rất thích',
      verifiedPurchase: true,
      createdAt: '2026-11-27T03:00:00.000Z',
    });
  });

  it('không để lộ mã khách, mã đơn hay email của người đánh giá', () => {
    const json = JSON.stringify(toReviewResponse(review));
    expect(json).not.toContain('KH0001');
    expect(json).not.toContain('DH000012');
    expect(json).not.toContain('Email');
  });
});
