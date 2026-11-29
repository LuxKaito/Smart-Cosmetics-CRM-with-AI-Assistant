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

/** Dòng `id = 1` tạo trước khi có các cột mới: synchronize thêm cột với giá trị null. */
const legacyRow = (): ShopSettings =>
  Object.assign(storedRow(), {
    shopHighlights: null,
    shopSocials: null,
    shopAnnouncements: null,
    shippingInnerProvinces: null,
    shippingInnerDays: null,
    shippingNationwideDays: null,
    paymentMethods: null,
    bookingServices: null,
    bookingRooms: null,
    loyaltyTiers: null,
    inventoryLowStockThreshold: null,
    inventoryBestSellerMinSold: null,
  });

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
      loyalty: DEFAULT_SETTINGS.loyalty,
      inventory: DEFAULT_SETTINGS.inventory,
      updatedAt: UPDATED_AT.toISOString(),
      updatedBy: null,
    });
    expect(db.row?.bookingServices).toEqual(DEFAULT_SETTINGS.booking.services);
  });

  it('dòng cũ (có từ trước khi thêm cột, các cột mới là null): đọc ra giá trị khởi tạo, không chèn dòng mới', async () => {
    const { service, insertBuilder } = setup(legacyRow());

    const settings = await service.getSettings();

    expect(insertBuilder.execute).not.toHaveBeenCalled();
    expect(settings.shop).toEqual({ ...DEFAULT_SETTINGS.shop, websiteUrl: 'http://localhost:3000' });
    expect(settings.shipping).toEqual(DEFAULT_SETTINGS.shipping);
    expect(settings.payment).toEqual(DEFAULT_SETTINGS.payment);
    expect(settings.booking).toEqual(DEFAULT_SETTINGS.booking);
    expect(settings.loyalty).toEqual(DEFAULT_SETTINGS.loyalty);
    expect(settings.inventory).toEqual(DEFAULT_SETTINGS.inventory);
  });

  it('dòng cũ có consultants = 3, chưa có danh sách phòng: sinh "Phòng tư vấn 1…3", consultants = 3', async () => {
    const { service } = setup(Object.assign(legacyRow(), { bookingConsultants: 3 }));

    const settings = await service.getSettings();

    expect(settings.booking.rooms).toEqual(['Phòng tư vấn 1', 'Phòng tư vấn 2', 'Phòng tư vấn 3']);
    expect(settings.booking.consultants).toBe(3);
  });

  it('dòng cũ: lưu danh sách phòng thì ghi cột booking_rooms và booking_consultants = số phòng', async () => {
    const { service, db } = setup(Object.assign(legacyRow(), { bookingConsultants: 3 }));

    const saved = await service.updateSettings({
      payload: { booking: { rooms: ['Phòng Hồng', 'Phòng Xanh'], consultants: 7 } },
      updatedBy: null,
    });

    expect(saved.booking).toMatchObject({ rooms: ['Phòng Hồng', 'Phòng Xanh'], consultants: 2 });
    expect(db.row).toMatchObject({ bookingRooms: ['Phòng Hồng', 'Phòng Xanh'], bookingConsultants: 2 });
  });

  it('cột booking_consultants lệch với danh sách phòng đã lưu: số phòng theo danh sách', async () => {
    const { service } = setup(Object.assign(storedRow(), { bookingConsultants: 5 }));
    expect((await service.getSettings()).booking).toMatchObject({
      consultants: 2,
      rooms: DEFAULT_SETTINGS.booking.rooms,
    });
  });

  it('dòng cũ: lưu một trường không liên quan thì ghi đủ các cột mới bằng giá trị khởi tạo', async () => {
    const { service, db } = setup(legacyRow());

    const saved = await service.updateSettings({ payload: { payment: { holdMinutes: 45 } }, updatedBy: null });

    expect(saved.payment).toEqual({ holdMinutes: 45, methods: { cod: true, sepay: true } });
    expect(db.row).toMatchObject({
      paymentHoldMinutes: 45,
      paymentMethods: { cod: true, sepay: true },
      bookingServices: DEFAULT_SETTINGS.booking.services,
      bookingRooms: DEFAULT_SETTINGS.booking.rooms,
      bookingConsultants: 2,
      shopHighlights: DEFAULT_SETTINGS.shop.highlights,
      loyaltyTiers: DEFAULT_SETTINGS.loyalty.tiers,
      inventoryLowStockThreshold: 10,
    });
  });

  it('dòng cũ: sửa một phần nhóm mới (mạng xã hội) được gộp với giá trị khởi tạo', async () => {
    const { service } = setup(legacyRow());

    const saved = await service.updateSettings({
      payload: { shop: { socials: { instagram: 'https://instagram.com/luxberry' } } },
      updatedBy: null,
    });

    expect(saved.shop.socials).toEqual({
      ...DEFAULT_SETTINGS.shop.socials,
      instagram: 'https://instagram.com/luxberry',
    });
    expect(saved.shop.highlights).toEqual(DEFAULT_SETTINGS.shop.highlights);
  });

  it('bản đọc không dùng chung đối tượng với giá trị khởi tạo', async () => {
    const { service } = setup(legacyRow());
    const settings = await service.getSettings();
    settings.booking.services[0].prepare.push('thêm');
    expect(DEFAULT_SETTINGS.booking.services[0].prepare).toHaveLength(3);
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
