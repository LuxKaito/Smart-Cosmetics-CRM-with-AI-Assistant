import { DataSource, Repository } from 'typeorm';
import { Product } from '../../product/entities/product.entity';
import { ProductEventService } from '../../product/services/product-event.service';
import { Review } from '../entities/review.entity';
import { PurchaseVerifierService } from './purchase-verifier.service';
import { ReviewService } from './review.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được. Test này tự truyền repository giả
// vào constructor, nên chỉ cần thay decorator @InjectRepository bằng một decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const PRODUCT = { id: '10', code: 'SP000010', ratingAvg: 4.5, reviewCount: 3 };
const SAVED = {
  id: '77',
  customerName: 'Lan',
  rating: 5,
  comment: 'Rất thích',
  verifiedPurchase: true,
  createdAt: new Date('2026-11-29T03:00:00.000Z'),
};

/** Dựng service với database giả: `duplicated` = khách đã đánh giá, `purchase` = kết quả kiểm tra đã mua. */
const build = ({ duplicated = false, purchase = 'PURCHASED' as string } = {}) => {
  const runner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    query: jest.fn().mockResolvedValue({ records: [{ rating: '4.6', count: 4 }] }),
    manager: {
      findOneOrFail: jest.fn().mockResolvedValue({ id: PRODUCT.id }),
      existsBy: jest.fn().mockResolvedValue(false),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: SAVED.id }] }),
    },
  };
  const dataSource = { createQueryRunner: () => runner } as unknown as DataSource;
  const reviews = {
    existsBy: jest.fn().mockResolvedValue(duplicated),
    findOneByOrFail: jest.fn().mockResolvedValue(SAVED),
  } as unknown as Repository<Review>;
  const products = { findOne: jest.fn().mockResolvedValue(PRODUCT) } as unknown as Repository<Product>;
  const verifier = {
    check: jest.fn().mockResolvedValue({ status: purchase, orderCode: 'DH001500' }),
  } as unknown as PurchaseVerifierService;
  const events = { emitUpserted: jest.fn() };
  const service = new ReviewService(dataSource, reviews, products, verifier, events as unknown as ProductEventService);
  return { service, events, runner };
};

const request = {
  productCode: 'SP000010',
  rating: 5,
  comment: 'Rất thích',
  customerName: 'Lan',
  viewer: { isAuthenticated: true, customerCode: 'KH0001' },
};

describe('ReviewService.create — đồng bộ điểm đánh giá sang chatbot', () => {
  it('sau khi lưu xong đánh giá thì phát product-upserted cho đúng sản phẩm (điểm, số đánh giá mới)', async () => {
    const { service, events, runner } = build();
    const out = await service.create(request);
    expect(out.summary).toEqual({ rating: 4.6, reviewCount: 4 });
    expect(events.emitUpserted).toHaveBeenCalledTimes(1);
    expect(events.emitUpserted).toHaveBeenCalledWith([PRODUCT.id]);
    // phát SAU commit: sự kiện được dựng từ dữ liệu đã lưu
    expect(runner.commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      events.emitUpserted.mock.invocationCallOrder[0],
    );
  });

  it('không lưu được đánh giá (đã đánh giá rồi, chưa mua) thì không phát gì', async () => {
    const duplicated = build({ duplicated: true });
    await expect(duplicated.service.create(request)).rejects.toBeDefined();
    expect(duplicated.events.emitUpserted).not.toHaveBeenCalled();

    const notBought = build({ purchase: 'NOT_PURCHASED' });
    await expect(notBought.service.create(request)).rejects.toBeDefined();
    expect(notBought.events.emitUpserted).not.toHaveBeenCalled();
  });
});
