import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { ShopSettings } from '../entities/shop-settings.entity';
import { toSettingsColumns } from '../mappers/settings.mapper';
import { DEFAULT_SETTINGS } from '../utils/settings-defaults';
import { SETTINGS_CACHE_TTL_MS, SettingsService } from './settings.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền repository giả.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const UPDATED_AT = new Date('2026-11-28T08:00:00.000Z');

/** Database giả một bảng shop_settings: `row` là dòng đang lưu (null = bảng trống). */
const setup = (initial: ShopSettings | null = null) => {
  const db = { row: initial };
  const insertBuilder = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn(function (this: unknown, values: Partial<ShopSettings>) {
      insertBuilder.pending = values;
      return this;
    }),
    orIgnore: jest.fn().mockReturnThis(),
    execute: jest.fn(async () => {
      if (!db.row) db.row = Object.assign(new ShopSettings(), insertBuilder.pending, { updatedAt: UPDATED_AT });
    }),
    pending: {} as Partial<ShopSettings>,
  };
  const manager = {
    findOneBy: jest.fn(async () => (db.row ? Object.assign(new ShopSettings(), db.row) : null)),
    findOne: jest.fn(async () => (db.row ? Object.assign(new ShopSettings(), db.row) : null)),
    createQueryBuilder: jest.fn(() => insertBuilder),
    save: jest.fn(async (_entity: unknown, row: ShopSettings) => {
      db.row = Object.assign(new ShopSettings(), row, { updatedAt: new Date('2026-11-28T09:00:00.000Z') });
      return db.row;
    }),
    transaction: jest.fn(async (work: (m: unknown) => Promise<unknown>) => work(manager)),
  };
  const repo = { manager } as unknown as Repository<ShopSettings>;
  const service = new SettingsService(repo, { websiteUrl: 'http://localhost:3000' });
  return { service, manager, insertBuilder, db };
};

const storedRow = (): ShopSettings =>
  Object.assign(new ShopSettings(), toSettingsColumns(DEFAULT_SETTINGS), { updatedBy: null, updatedAt: UPDATED_AT });

describe('SettingsService', () => {
  afterEach(() => jest.useRealTimers());

  it('bảng trống: tạo dòng id = 1 bằng giá trị khởi tạo (ON CONFLICT DO NOTHING) rồi trả cài đặt', async () => {
    const { service, insertBuilder, db } = setup();

    const settings = await service.getSettings();

    expect(insertBuilder.orIgnore).toHaveBeenCalled();
    expect(db.row?.id).toBe(1);
    expect(settings).toEqual({
      shop: { ...DEFAULT_SETTINGS.shop, websiteUrl: 'http://localhost:3000' },
      shipping: DEFAULT_SETTINGS.shipping,
      payment: DEFAULT_SETTINGS.payment,
      booking: DEFAULT_SETTINGS.booking,
      updatedAt: UPDATED_AT.toISOString(),
      updatedBy: null,
    });
  });

  it('đã có dòng thì không chèn', async () => {
    const { service, insertBuilder } = setup(storedRow());
    await service.getSettings();
    expect(insertBuilder.execute).not.toHaveBeenCalled();
  });

  it('giữ bản đọc 30 giây, quá hạn thì đọc lại database', async () => {
    jest.useFakeTimers({ now: UPDATED_AT });
    const { service, manager } = setup(storedRow());

    await service.getSettings();
    await service.getSettings();
    expect(manager.findOneBy).toHaveBeenCalledTimes(1);

    jest.setSystemTime(UPDATED_AT.getTime() + SETTINGS_CACHE_TTL_MS + 1);
    await service.getSettings();
    expect(manager.findOneBy).toHaveBeenCalledTimes(2);
  });

  it('lưu: gộp từng phần, ghi người sửa, xoá cache để lần đọc sau thấy ngay giá trị mới', async () => {
    const { service } = setup(storedRow());
    await service.getSettings();

    const saved = await service.updateSettings({
      payload: { shipping: { nationwideFee: 45000 } },
      updatedBy: 'admin@luxberry.vn',
    });

    expect(saved.shipping).toEqual({ ...DEFAULT_SETTINGS.shipping, nationwideFee: 45000 });
    expect(saved.updatedBy).toBe('admin@luxberry.vn');
    expect(saved.shop.websiteUrl).toBe('http://localhost:3000');
    expect((await service.getSettings()).shipping.nationwideFee).toBe(45000);
  });

  it('lưu: khoá dòng trong transaction', async () => {
    const { service, manager } = setup(storedRow());
    await service.updateSettings({ payload: { payment: { holdMinutes: 45 } }, updatedBy: null });

    expect(manager.transaction).toHaveBeenCalled();
    expect(manager.findOne).toHaveBeenCalledWith(ShopSettings, {
      where: { id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('dữ liệu sai: VALIDATION_ERROR 400 kèm trường sai, không ghi gì', async () => {
    const { service, manager } = setup(storedRow());

    const error = await service
      .updateSettings({ payload: { booking: { open: '21:00' } }, updatedBy: 'admin@luxberry.vn' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RpcException);
    expect((error as RpcException).getError()).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      details: ['booking.close: giờ kết thúc phải sau giờ bắt đầu'],
    });
    expect(manager.save).not.toHaveBeenCalled();
  });
});
