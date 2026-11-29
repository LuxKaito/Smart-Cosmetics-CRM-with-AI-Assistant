import { Voucher } from '../entities/voucher.entity';
import type { VoucherRepository } from '../repositories/voucher.repository';
import { VoucherAdminService } from './voucher-admin.service';

// Repository thật kéo theo @nestjs/typeorm (gói ESM Jest không nạp được); ở đây dùng bản giả bên dưới.
jest.mock('../repositories/voucher.repository', () => ({ VoucherRepository: class {} }));

const row = (overrides: Partial<Voucher> = {}): Voucher =>
  Object.assign(new Voucher(), {
    id: '7',
    code: 'SALE10',
    name: 'Giảm 10%',
    description: null,
    discountType: 'percent',
    discountValue: 10,
    minOrderValue: 0,
    maxDiscount: 50_000,
    startDate: new Date('2026-11-30T17:00:00.000Z'),
    endDate: new Date('2026-12-31T16:59:59.999Z'),
    usageLimit: 100,
    usedCount: 5,
    perUserLimit: 1,
    isActive: true,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    ...overrides,
  });

/**
 * Bảng `vouchers` giả có một dòng. `findById` trả BẢN SAO (như TypeORM đọc từ database); `onRead` cho phép một đơn hàng
 * khác tăng `used_count` ngay sau lần đọc đó, tức là giữa lúc quản trị viên đọc và lúc ghi.
 */
const setup = (initial: Voucher = row()) => {
  const db = { row: { ...initial } as Voucher };
  let onRead: (() => void) | null = null;
  const repository = {
    findById: jest.fn(async (id: string) => {
      if (id !== db.row.id) return null;
      const copy = Object.assign(new Voucher(), { ...db.row });
      const hook = onRead;
      onRead = null;
      hook?.();
      return copy;
    }),
    findByCode: jest.fn(async (code: string) => (code === db.row.code ? Object.assign(new Voucher(), db.row) : null)),
    // save(entity) ghi lại mọi cột của entity, kể cả usedCount đã cũ.
    save: jest.fn(async (entity: Voucher) => {
      db.row = { ...db.row, ...entity } as Voucher;
      return entity;
    }),
    update: jest.fn(async (id: string, patch: Partial<Voucher>) => {
      if (id === db.row.id) db.row = { ...db.row, ...patch } as Voucher;
    }),
    create: jest.fn((values: Partial<Voucher>) => Object.assign(new Voucher(), values)),
  };
  const service = new VoucherAdminService(repository as unknown as VoucherRepository);
  const incrementAfterNextRead = () => {
    onRead = () => {
      db.row = { ...db.row, usedCount: db.row.usedCount + 1 } as Voucher;
    };
  };
  return { service, repository, db, incrementAfterNextRead };
};

const rpcCode = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: { getError?: () => { code?: string } }) => error.getError?.()?.code,
  );

describe('VoucherAdminService.update', () => {
  it('đơn hàng tăng lượt dùng giữa lúc đọc và lúc ghi: lượt dùng không bị ghi đè', async () => {
    const { service, db, incrementAfterNextRead } = setup();
    incrementAfterNextRead();

    const result = await service.update({ id: '7', changes: { name: 'Giảm 10% tháng 12' } });

    expect(db.row.usedCount).toBe(6);
    expect(db.row.name).toBe('Giảm 10% tháng 12');
    expect(result.voucher.usedCount).toBe(6);
  });

  it('chỉ ghi các cột quản trị viên sửa; usedCount gửi kèm bị bỏ qua; không dùng save()', async () => {
    const { service, repository } = setup();
    await service.update({
      id: '7',
      changes: { discountValue: 15, usedCount: 0 } as unknown as Parameters<
        VoucherAdminService['update']
      >[0]['changes'],
    });
    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith('7', { discountValue: 15 });
  });

  it('ngày dạng yyyy-mm-dd thành mốc đầu / cuối ngày giờ Việt Nam', async () => {
    const { service, db } = setup();
    await service.update({ id: '7', changes: { startDate: '2026-12-05', endDate: '2026-12-05' } });
    expect(db.row.startDate.toISOString()).toBe('2026-12-04T17:00:00.000Z');
    expect(db.row.endDate.toISOString()).toBe('2026-12-05T16:59:59.999Z');
  });

  it('null ở trường không nhận null: 400, không ghi gì', async () => {
    const { service, repository } = setup();
    expect(await rpcCode(service.update({ id: '7', changes: { name: null } as never }))).toBe('VALIDATION_ERROR');
    expect(await rpcCode(service.update({ id: '7', changes: { discountValue: null } as never }))).toBe(
      'VALIDATION_ERROR',
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('maxDiscount null xoá trần giảm; đổi sang loại cố định thì luôn xoá trần', async () => {
    const { service, db } = setup();
    await service.update({ id: '7', changes: { maxDiscount: null } });
    expect(db.row.maxDiscount).toBeNull();

    const second = setup();
    await second.service.update({ id: '7', changes: { discountType: 'fixed', discountValue: 20_000 } });
    expect(second.db.row.maxDiscount).toBeNull();
    expect(second.db.row.discountType).toBe('fixed');
  });

  it('loại cố định không nhận trần giảm, kể cả khi trần hiện tại đã là null', async () => {
    const fixed = setup(row({ discountType: 'fixed', discountValue: 20_000, maxDiscount: null }));
    await fixed.service.update({ id: '7', changes: { maxDiscount: 5000 } });
    expect(fixed.db.row.maxDiscount).toBeNull();

    const switching = setup(row({ maxDiscount: null }));
    await switching.service.update({
      id: '7',
      changes: { discountType: 'fixed', discountValue: 20_000, maxDiscount: 30_000 },
    });
    expect(switching.db.row.maxDiscount).toBeNull();
  });

  it('kiểm lại cả định nghĩa sau khi gộp: ngày kết thúc trước ngày bắt đầu đang có thì 400', async () => {
    const { service, repository } = setup();
    expect(await rpcCode(service.update({ id: '7', changes: { endDate: '2026-11-01' } }))).toBe(
      'INVALID_VOUCHER_DATE_RANGE',
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('không có gì để đổi thì không gọi update (TypeORM báo lỗi khi SET rỗng)', async () => {
    const { service, repository } = setup();
    const result = await service.update({ id: '7', changes: {} });
    expect(repository.update).not.toHaveBeenCalled();
    expect(result.voucher.code).toBe('SALE10');
  });

  it('mã trùng voucher khác: 409', async () => {
    const { service, repository } = setup();
    repository.findByCode.mockResolvedValueOnce(row({ id: '8', code: 'OTHER' }));
    expect(await rpcCode(service.update({ id: '7', changes: { code: 'other' } }))).toBe('VOUCHER_CODE_EXISTS');
  });
});

describe('VoucherAdminService.delete', () => {
  it('ngừng kích hoạt bằng update; lượt dùng tăng cùng lúc vẫn giữ', async () => {
    const { service, repository, db, incrementAfterNextRead } = setup();
    incrementAfterNextRead();
    const result = await service.delete('7');
    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith('7', { isActive: false });
    expect(db.row).toMatchObject({ isActive: false, usedCount: 6 });
    expect(result).toMatchObject({ deleted: true, voucher: { isActive: false, usedCount: 6 } });
  });
});

describe('VoucherAdminService.create', () => {
  it('ngày dạng yyyy-mm-dd thành mốc đầu / cuối ngày giờ Việt Nam', async () => {
    const { service, repository } = setup();
    repository.findByCode.mockResolvedValue(null);
    const result = await service.create({
      code: 'NEW',
      discountType: 'fixed',
      discountValue: 10_000,
      startDate: '2026-12-01',
      endDate: '2026-12-01',
    });
    expect(result.voucher.startDate).toBe('2026-11-30T17:00:00.000Z');
    expect(result.voucher.endDate).toBe('2026-12-01T16:59:59.999Z');
    expect(result.voucher.usedCount).toBe(0);
  });
});
