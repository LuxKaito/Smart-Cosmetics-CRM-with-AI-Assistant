import { FlashEntry } from '../mappers/flash-sale.mapper';
import { FlashSaleRepository } from '../repositories/flash-sale.repository';
import { FlashSaleCacheService } from './flash-sale-cache.service';

jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const HOUR = 60 * 60 * 1000;
const entry = (overrides: Partial<FlashEntry> = {}): FlashEntry => ({
  itemId: '12',
  productId: '7',
  variantId: null,
  saleCode: 'FS-1',
  flashPrice: 99_000,
  quota: 100,
  sold: 0,
  perOrderLimit: 2,
  sortOrder: 0,
  startsAt: new Date(Date.now() - HOUR),
  endsAt: new Date(Date.now() + HOUR),
  saleIsActive: true,
  ...overrides,
});

describe('FlashSaleCacheService', () => {
  it('trả dòng của đợt đang chạy, bỏ đợt sắp tới của cùng sản phẩm; hết giờ giữa hai lần nạp thì không trả nữa', async () => {
    const running = entry();
    const upcoming = entry({
      itemId: '13',
      startsAt: new Date(Date.now() + 2 * HOUR),
      endsAt: new Date(Date.now() + 3 * HOUR),
    });
    const repository = { findOpenEntries: jest.fn().mockResolvedValue([upcoming, running]) };
    const cache = new FlashSaleCacheService(repository as unknown as FlashSaleRepository);

    await cache.refresh();

    expect(cache.activeEntry('7')?.itemId).toBe('12');
    expect(cache.activeEntry('8')).toBeNull();
    expect(cache.activeEntry('7', new Date(Date.now() + 1.5 * HOUR))).toBeNull();
    expect(cache.activeEntry('7', new Date(Date.now() + 2.5 * HOUR))?.itemId).toBe('13');
  });

  it('lỗi database: giữ bản đang có', async () => {
    const repository = {
      findOpenEntries: jest.fn().mockResolvedValueOnce([entry()]).mockRejectedValueOnce(new Error('mất kết nối')),
    };
    const cache = new FlashSaleCacheService(repository as unknown as FlashSaleRepository);

    await cache.refresh();
    await cache.refresh();

    expect(cache.activeEntry('7')?.itemId).toBe('12');
  });

  it('gọi nạp lại trong lúc đang nạp: chạy thêm đúng một lượt sau lượt hiện tại', async () => {
    let release: () => void = () => undefined;
    const first = new Promise<FlashEntry[]>((resolve) => {
      release = () => resolve([]);
    });
    const repository = {
      findOpenEntries: jest
        .fn()
        .mockReturnValueOnce(first)
        .mockResolvedValue([entry({ sold: 5 })]),
    };
    const cache = new FlashSaleCacheService(repository as unknown as FlashSaleRepository);

    const a = cache.refresh();
    const b = cache.refresh();
    const c = cache.refresh();
    release();
    await Promise.all([a, b, c]);

    expect(repository.findOpenEntries).toHaveBeenCalledTimes(2);
    expect(cache.activeEntry('7')?.sold).toBe(5);
  });
});
