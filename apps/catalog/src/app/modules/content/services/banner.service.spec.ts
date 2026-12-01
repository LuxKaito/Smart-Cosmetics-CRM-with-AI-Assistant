import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { Brand } from '../../product/entities/brand.entity';
import { Category } from '../../product/entities/category.entity';
import { Banner } from '../entities/banner.entity';
import { BannerService } from './banner.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền repository giả.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const NOW = new Date('2026-11-29T05:00:00.000Z');
const d = (value: string) => new Date(value);

let nextId = 100;
const banner = (over: Partial<Banner> = {}): Banner =>
  Object.assign(new Banner(), {
    id: String(nextId++),
    title: 'Ảnh',
    imageUrl: '/banner/a.png',
    publicId: null,
    mobileImageUrl: null,
    linkUrl: null,
    position: 'PROMO',
    sortOrder: 0,
    isActive: true,
    startsAt: null,
    endsAt: null,
    caption: null,
    createdAt: d('2026-11-01T00:00:00.000Z'),
    updatedAt: d('2026-11-01T00:00:00.000Z'),
    ...over,
  });

/** So khớp `where` dạng bằng nhau (position, isActive, id) như TypeORM; đủ cho các truy vấn BannerService gửi. */
const matches = (row: Banner, where: Record<string, unknown> = {}) =>
  Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value);

/** Kho giả trong bộ nhớ: chỉ những hàm BannerService gọi tới. */
const setup = (
  stored: Banner[] = [],
  categorySlugs: string[] = ['cham-soc-da', 'mat-na', 'trang-diem'],
  brandNames: string[] = ['MD CARE', 'Glorie'],
) => {
  const rows = [...stored];
  const tx = { update: jest.fn(async () => ({ affected: 1 })) };
  const repo = {
    find: jest.fn(async (options: { where?: Record<string, unknown> } = {}) =>
      rows.filter((row) => matches(row, options.where)),
    ),
    findOneBy: jest.fn(async (where: Record<string, unknown>) => rows.find((row) => matches(row, where)) ?? null),
    create: jest.fn((data: Partial<Banner>) => Object.assign(new Banner(), data)),
    save: jest.fn(async (entity: Banner) => {
      if (!entity.id) {
        Object.assign(entity, { id: String(nextId++), createdAt: NOW, updatedAt: NOW });
        rows.push(entity);
      }
      return entity;
    }),
    delete: jest.fn(async () => ({ affected: 1 })),
    query: jest.fn(async () => []),
    manager: { transaction: jest.fn(async (work: (manager: typeof tx) => Promise<unknown>) => work(tx)) },
  };
  const categories = {
    existsBy: jest.fn(async (where: { slug: string }) => categorySlugs.includes(where.slug)),
  };
  // ILike(tên đã thoát ký tự đặc biệt): so không phân biệt hoa thường như ILIKE của PostgreSQL.
  const brands = {
    exists: jest.fn(async ({ where }: { where: { name: { value: string } } }) =>
      brandNames.some((name) => name.toLowerCase() === where.name.value.replace(/\\(.)/g, '$1').toLowerCase()),
    ),
  };
  const service = new BannerService(
    repo as unknown as Repository<Banner>,
    categories as unknown as Repository<Category>,
    brands as unknown as Repository<Brand>,
  );
  return { service, repo, categories, brands, tx, rows };
};

/** Payload lỗi do rpcError() ném ra: { code, statusCode, details }. */
const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as RpcException).getError() as { code: string; statusCode: number; details?: unknown };
  }
  throw new Error('không ném lỗi');
};

const payload = (over: Record<string, unknown> = {}) => ({
  title: 'Ưu đãi tháng 12',
  imageUrl: '/banner/b.png',
  position: 'PROMO',
  ...over,
});

describe('BannerService: giới hạn ô theo thời gian', () => {
  it('tạo PROMO khi đã có 2 ảnh đang bật không hẹn giờ thì ô đầy (409, kèm vị trí và giới hạn)', async () => {
    const { service, repo } = setup([banner(), banner()]);

    const error = await errorOf(service.create(payload(), NOW));

    expect(error).toMatchObject({
      code: 'BANNER_SLOT_FULL',
      statusCode: 409,
      details: { position: 'PROMO', limit: 2 },
    });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('ảnh cũ hết hạn đúng lúc ảnh mới bắt đầu thì xếp lịch thay thế được', async () => {
    const { service } = setup([banner(), banner({ endsAt: d('2026-12-01T00:00:00.000Z') })]);

    const { banner: dto } = await service.create(payload({ startsAt: '2026-12-01T00:00:00.000Z' }), NOW);

    expect(dto).toMatchObject({
      position: 'PROMO',
      startsAt: '2026-12-01T00:00:00.000Z',
      displayStatus: 'SCHEDULED',
    });
  });

  it('ảnh đã hết giờ (vẫn bật) không còn chiếm ô: chỉ tính từ bây giờ trở đi', async () => {
    const { service } = setup([banner(), banner({ endsAt: d('2026-11-01T00:00:00.000Z') })]);

    const { banner: dto } = await service.create(payload(), NOW);

    expect(dto.displayStatus).toBe('LIVE');
  });

  it('ảnh mới đã hết giờ ngay lúc lưu thì không chiếm ô', async () => {
    const { service } = setup([banner(), banner()]);

    const { banner: dto } = await service.create(payload({ endsAt: '2026-11-01T00:00:00.000Z' }), NOW);

    expect(dto.displayStatus).toBe('EXPIRED');
  });

  it('ảnh mới đang tắt thì không tính giới hạn', async () => {
    const { service } = setup([banner(), banner()]);

    const { banner: dto } = await service.create(payload({ isActive: false }), NOW);

    expect(dto.displayStatus).toBe('DISABLED');
  });

  it('ô nhiều ảnh: hai ảnh nối tiếp nhau chỉ chiếm 1 chỗ tại mỗi thời điểm', async () => {
    const { service } = setup([
      banner(),
      banner({ endsAt: d('2026-12-10T00:00:00.000Z') }),
      banner({ startsAt: d('2026-12-10T00:00:00.000Z') }),
    ]);

    await expect(errorOf(service.create(payload(), NOW))).resolves.toMatchObject({
      code: 'BANNER_SLOT_FULL',
      details: { position: 'PROMO', limit: 2 },
    });
  });

  it('bật lại ảnh trong ô đầy thì 409; tắt thì luôn được', async () => {
    const live = banner();
    const off = banner({ isActive: false });
    const { service } = setup([live, banner(), off]);

    await expect(errorOf(service.update({ id: off.id, payload: { isActive: true } }, NOW))).resolves.toMatchObject({
      code: 'BANNER_SLOT_FULL',
      statusCode: 409,
    });
    const { banner: dto } = await service.update({ id: live.id, payload: { isActive: false } }, NOW);
    expect(dto.isActive).toBe(false);
  });

  it('sửa chữ của ảnh đang bật (không đổi lịch) không bị chặn kể cả khi ô đang vượt giới hạn do dữ liệu cũ', async () => {
    const first = banner();
    const { service } = setup([first, banner(), banner()]);

    const { banner: dto } = await service.update({ id: first.id, payload: { title: 'Tên mới' } }, NOW);

    expect(dto.title).toBe('Tên mới');
  });

  it('đổi lịch của ảnh đang bật thì kiểm lại giới hạn, không đếm chính nó', async () => {
    const first = banner({ endsAt: d('2026-12-01T00:00:00.000Z') });
    const second = banner({ startsAt: d('2026-12-01T00:00:00.000Z') });
    const { service } = setup([first, second, banner()]);

    await expect(
      errorOf(service.update({ id: first.id, payload: { endsAt: '2026-12-05T00:00:00.000Z' } }, NOW)),
    ).resolves.toMatchObject({ code: 'BANNER_SLOT_FULL' });
    const { banner: dto } = await service.update(
      { id: first.id, payload: { endsAt: '2026-11-30T00:00:00.000Z' } },
      NOW,
    );
    expect(dto.endsAt).toBe('2026-11-30T00:00:00.000Z');
  });
});

describe('BannerService: hẹn giờ và liên kết', () => {
  it('giờ kết thúc không sau giờ bắt đầu thì BANNER_SCHEDULE_INVALID (400)', async () => {
    const { service } = setup();

    await expect(
      errorOf(
        service.create(payload({ startsAt: '2026-12-02T00:00:00.000Z', endsAt: '2026-12-02T00:00:00.000Z' }), NOW),
      ),
    ).resolves.toMatchObject({ code: 'BANNER_SCHEDULE_INVALID', statusCode: 400 });
  });

  it('sửa chỉ giờ kết thúc: so với giờ bắt đầu đang lưu', async () => {
    const stored = banner({ startsAt: d('2026-12-05T00:00:00.000Z') });
    const { service } = setup([stored]);

    await expect(
      errorOf(service.update({ id: stored.id, payload: { endsAt: '2026-12-01T00:00:00.000Z' } }, NOW)),
    ).resolves.toMatchObject({ code: 'BANNER_SCHEDULE_INVALID' });
  });

  it('thiếu tiêu đề hoặc giờ sai định dạng thì VALIDATION_ERROR', async () => {
    const { service } = setup();

    await expect(errorOf(service.create(payload({ title: '' }), NOW))).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(errorOf(service.create(payload({ startsAt: 'mai' }), NOW))).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it.each([
    ['không có liên kết', undefined],
    ['liên kết không phải trang danh mục', '/products?sort=-soldCount'],
    ['trang tất cả sản phẩm', '/collections/all'],
    ['danh mục không tồn tại', '/collections/khong-co'],
  ])('ô HOT: %s thì BANNER_LINK_INVALID (400)', async (_label, linkUrl) => {
    const { service } = setup();

    await expect(errorOf(service.create(payload({ position: 'HOT', linkUrl }), NOW))).resolves.toMatchObject({
      code: 'BANNER_LINK_INVALID',
      statusCode: 400,
    });
  });

  it('ô HOT: liên kết tới danh mục có thật thì lưu, kèm dòng chữ nhỏ', async () => {
    const { service, categories } = setup();

    const { banner: dto } = await service.create(
      payload({ position: 'HOT', linkUrl: '/collections/cham-soc-da', caption: 'Da khoẻ' }),
      NOW,
    );

    expect(categories.existsBy).toHaveBeenCalledWith({ slug: 'cham-soc-da', isActive: true });
    expect(dto).toMatchObject({ position: 'HOT', linkUrl: '/collections/cham-soc-da', caption: 'Da khoẻ' });
  });

  it.each([
    ['tên đúng như dữ liệu', '/collections/all?brands=Glorie'],
    ['khác hoa thường, khoảng trắng viết +', '/collections/all?brands=md+care'],
    ['khoảng trắng viết %20', '/collections/all?brands=MD%20CARE'],
  ])('ô HOT: liên kết thương hiệu có thật (%s) thì lưu', async (_label, linkUrl) => {
    const { service, brands, categories } = setup();

    const { banner: dto } = await service.create(payload({ position: 'HOT', linkUrl }), NOW);

    expect(dto).toMatchObject({ position: 'HOT', linkUrl });
    expect(brands.exists).toHaveBeenCalledTimes(1);
    expect(categories.existsBy).not.toHaveBeenCalled();
  });

  it.each([
    ['thương hiệu không có', '/collections/all?brands=Khong%20Co'],
    ['hai thương hiệu', '/collections/all?brands=Glorie&brands=MD+CARE'],
    ['thêm tham số khác', '/collections/all?brands=Glorie&sort=-soldCount'],
    ['ký tự đại diện của LIKE', '/collections/all?brands=Glo%25'],
  ])('ô HOT: %s thì BANNER_LINK_INVALID', async (_label, linkUrl) => {
    const { service } = setup();

    await expect(errorOf(service.create(payload({ position: 'HOT', linkUrl }), NOW))).resolves.toMatchObject({
      code: 'BANNER_LINK_INVALID',
    });
  });

  it('ô HOT: sửa chữ mà gửi lại cùng liên kết (form gửi đủ trường) thì không kiểm lại danh mục', async () => {
    const stored = banner({ position: 'HOT', linkUrl: '/collections/da-xoa' });
    const { service, categories } = setup([stored]);

    await service.update(
      { id: stored.id, payload: { title: 'Tên mới', linkUrl: '/collections/da-xoa', isActive: false } },
      NOW,
    );

    expect(categories.existsBy).not.toHaveBeenCalled();
  });

  it('đổi ảnh sang ô HOT: kiểm liên kết đang lưu', async () => {
    const stored = banner({ position: 'HERO', linkUrl: '/products' });
    const { service } = setup([stored]);

    await expect(errorOf(service.update({ id: stored.id, payload: { position: 'HOT' } }, NOW))).resolves.toMatchObject({
      code: 'BANNER_LINK_INVALID',
    });
  });
});

describe('BannerService: ô Top bán chạy theo tab', () => {
  const tabLink = (slug: string) => `/collections/${slug}?sort=-soldCount`;
  const best = (slug: string, over: Partial<Banner> = {}) =>
    banner({ position: 'BESTSELLER', linkUrl: tabLink(slug), ...over });
  const bestPayload = (slug: string | undefined, over: Record<string, unknown> = {}) =>
    payload({ position: 'BESTSELLER', linkUrl: slug === undefined ? undefined : tabLink(slug), ...over });

  it.each([
    ['không có liên kết', undefined],
    ['danh mục không tồn tại', tabLink('khong-co')],
    ['liên kết không theo lượt bán', '/collections/mat-na?sort=price'],
    ['liên kết ngoài trang danh mục', '/products?sort=-soldCount'],
  ])('%s thì BANNER_LINK_INVALID', async (_label, linkUrl) => {
    const { service } = setup();

    await expect(errorOf(service.create(payload({ position: 'BESTSELLER', linkUrl }), NOW))).resolves.toMatchObject({
      code: 'BANNER_LINK_INVALID',
      statusCode: 400,
    });
  });

  it('tab "Toàn bộ" (all) không cần danh mục; tab danh mục kiểm danh mục đang bật; lưu kèm ảnh điện thoại', async () => {
    const { service, categories } = setup();

    const { banner: all } = await service.create(bestPayload('all', { mobileImageUrl: '/m/all.webp' }), NOW);
    expect(categories.existsBy).not.toHaveBeenCalled();
    const { banner: mask } = await service.create(bestPayload('mat-na'), NOW);

    expect(categories.existsBy).toHaveBeenCalledWith({ slug: 'mat-na', isActive: true });
    expect(all).toMatchObject({ position: 'BESTSELLER', linkUrl: tabLink('all'), mobileImageUrl: '/m/all.webp' });
    expect(mask.mobileImageUrl).toBeNull();
  });

  it('tab đã có ảnh đang hiện thì BANNER_TAB_TAKEN (409); tab khác vẫn còn chỗ', async () => {
    const { service, repo } = setup([best('mat-na')]);

    await expect(errorOf(service.create(bestPayload('mat-na'), NOW))).resolves.toMatchObject({
      code: 'BANNER_TAB_TAKEN',
      statusCode: 409,
      details: { position: 'BESTSELLER', tab: 'mat-na' },
    });
    expect(repo.save).not.toHaveBeenCalled();
    await expect(service.create(bestPayload('trang-diem'), NOW)).resolves.toBeDefined();
  });

  it('cùng tab: ảnh thay thế hẹn giờ nối tiếp được; ảnh tắt hoặc đã hết giờ không giữ tab', async () => {
    const { service } = setup([
      best('mat-na', { endsAt: d('2026-12-01T00:00:00.000Z') }),
      best('trang-diem', { isActive: false }),
      best('all', { endsAt: d('2026-11-01T00:00:00.000Z') }),
    ]);

    await expect(
      service.create(bestPayload('mat-na', { startsAt: '2026-12-01T00:00:00.000Z' }), NOW),
    ).resolves.toBeDefined();
    await expect(service.create(bestPayload('trang-diem'), NOW)).resolves.toBeDefined();
    await expect(service.create(bestPayload('all'), NOW)).resolves.toBeDefined();
  });

  it('sửa: chuyển ảnh đang bật sang tab đã có ảnh thì BANNER_TAB_TAKEN; sửa chữ thì không kiểm tab', async () => {
    const mask = best('mat-na');
    const makeup = best('trang-diem');
    const { service } = setup([mask, makeup]);

    await expect(
      errorOf(service.update({ id: makeup.id, payload: { linkUrl: tabLink('mat-na') } }, NOW)),
    ).resolves.toMatchObject({ code: 'BANNER_TAB_TAKEN' });
    const { banner: dto } = await service.update(
      { id: makeup.id, payload: { title: 'Trang điểm bán chạy', linkUrl: tabLink('trang-diem') } },
      NOW,
    );
    expect(dto.title).toBe('Trang điểm bán chạy');
  });

  it('bật lại ảnh của tab đang có ảnh khác thì BANNER_TAB_TAKEN', async () => {
    const off = best('mat-na', { isActive: false });
    const { service } = setup([best('mat-na'), off]);

    await expect(errorOf(service.update({ id: off.id, payload: { isActive: true } }, NOW))).resolves.toMatchObject({
      code: 'BANNER_TAB_TAKEN',
    });
  });

  it('khách: mỗi tab một ảnh (ảnh đứng trước trong ô), bỏ ảnh không đọc được tab', async () => {
    const { service } = setup([
      best('mat-na', { title: 'Mặt nạ 2', sortOrder: 1 }),
      best('mat-na', { title: 'Mặt nạ 1', sortOrder: 0 }),
      best('all', { title: 'Toàn bộ', sortOrder: 2 }),
      banner({ position: 'BESTSELLER', title: 'Cũ', linkUrl: null, sortOrder: 3 }),
    ]);

    const { items } = await service.getPublicList({ position: 'BESTSELLER' }, NOW);

    expect(items.map((item) => item.title)).toEqual(['Mặt nạ 1', 'Toàn bộ']);
  });
});

describe('BannerService: khởi động', () => {
  it('thêm cột mobile_image_url nếu chưa có (production tắt synchronize)', async () => {
    const { service, repo } = setup();

    await service.onModuleInit();

    expect(repo.query).toHaveBeenCalledWith(
      'ALTER TABLE IF EXISTS banners ADD COLUMN IF NOT EXISTS mobile_image_url varchar(1000)',
    );
  });

  it('lỗi khi thêm cột chỉ ghi log, không chặn khởi động', async () => {
    const { service, repo } = setup();
    repo.query.mockRejectedValueOnce(new Error('permission denied'));

    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });
});

describe('BannerService: danh sách, ô, thứ tự', () => {
  it('khách chỉ thấy ảnh đang hiện, cắt theo giới hạn từng ô', async () => {
    const { service } = setup([
      banner({ title: 'P1', sortOrder: 0 }),
      banner({ title: 'Lên lịch', startsAt: d('2026-12-01T00:00:00.000Z') }),
      banner({ title: 'Hết hạn', endsAt: d('2026-11-01T00:00:00.000Z') }),
      banner({ title: 'Tắt', isActive: false }),
      banner({ title: 'P2', sortOrder: 1 }),
      banner({ title: 'P3', sortOrder: 2 }),
      banner({ title: 'B1', position: 'BESTSELLER', linkUrl: '/collections/all?sort=-soldCount' }),
    ]);

    const { items } = await service.getPublicList({}, NOW);

    expect(items.map((item) => item.title)).toEqual(['P1', 'P2', 'B1']);
    expect(items.every((item) => item.displayStatus === 'LIVE')).toBe(true);
  });

  it('ảnh mới không gửi thứ tự thì xếp cuối ô', async () => {
    const { service } = setup([
      banner({ position: 'HERO', sortOrder: 0 }),
      banner({ position: 'HERO', sortOrder: 4 }),
      banner({ sortOrder: 9 }),
    ]);

    const { banner: dto } = await service.create(payload({ position: 'HERO' }), NOW);
    const { banner: chosen } = await service.create(payload({ position: 'HERO', sortOrder: 1 }), NOW);

    expect(dto.sortOrder).toBe(5);
    expect(chosen.sortOrder).toBe(1);
  });

  it('quản trị thấy mọi ảnh kèm trạng thái tính ra', async () => {
    const { service } = setup([banner({ isActive: false }), banner({ startsAt: d('2026-12-01T00:00:00.000Z') })]);

    const { items } = await service.getAdminList({ position: 'PROMO' }, NOW);

    expect(items.map((item) => item.displayStatus)).toEqual(['DISABLED', 'SCHEDULED']);
  });

  it('danh sách ô theo thứ tự trang chủ, kèm số đang hiện và số đang lên lịch', async () => {
    const { service } = setup([
      banner({ position: 'HERO' }),
      banner({ position: 'HERO', startsAt: d('2026-12-01T00:00:00.000Z') }),
      banner({ position: 'HERO', isActive: false }),
      banner({ position: 'HERO', endsAt: d('2026-11-01T00:00:00.000Z') }),
    ]);

    const slots = await service.getSlots(NOW);

    expect(slots.map((slot) => slot.position)).toEqual(['HERO', 'PROMO', 'HOT', 'BESTSELLER', 'BRAND']);
    expect(slots[0]).toMatchObject({ label: 'Băng chuyền chính', limit: 6, liveCount: 1, scheduledCount: 1 });
    expect(slots[2]).toMatchObject({ limit: 14, requiresCollectionLink: true, fallback: 'AUTO', liveCount: 0 });
    expect(slots[3]).toMatchObject({
      limit: 9,
      requiresTabLink: true,
      mobileImage: { recommendedSize: { width: 1200 } },
    });
  });

  it('đổi thứ tự: ghi sortOrder 0..n-1 trong một transaction và trả ô đã xếp', async () => {
    const [a, b, c] = [banner({ title: 'A' }), banner({ title: 'B', isActive: false }), banner({ title: 'C' })];
    const { service, repo, tx } = setup([a, b, c, banner({ position: 'HERO' })]);

    const { items } = await service.reorder({ position: 'PROMO', ids: [c.id, a.id, b.id] }, NOW);

    expect(repo.manager.transaction).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls).toEqual([
      [Banner, { id: c.id }, { sortOrder: 0 }],
      [Banner, { id: a.id }, { sortOrder: 1 }],
      [Banner, { id: b.id }, { sortOrder: 2 }],
    ]);
    expect(items.map((item) => [item.title, item.sortOrder])).toEqual([
      ['C', 0],
      ['A', 1],
      ['B', 2],
    ]);
  });

  it.each([
    ['thiếu banner của ô', (ids: string[]) => ids.slice(1)],
    ['thừa banner ô khác', (ids: string[], other: string) => [...ids, other]],
    ['trùng id', (ids: string[]) => [ids[0], ...ids]],
  ])('đổi thứ tự: %s thì VALIDATION_ERROR, không ghi gì', async (_label, build) => {
    const [a, b] = [banner(), banner({ isActive: false })];
    const other = banner({ position: 'HERO' });
    const { service, repo } = setup([a, b, other]);

    await expect(
      errorOf(service.reorder({ position: 'PROMO', ids: build([a.id, b.id], other.id) }, NOW)),
    ).resolves.toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 400 });
    expect(repo.manager.transaction).not.toHaveBeenCalled();
  });

  it('đổi thứ tự: vị trí lạ thì VALIDATION_ERROR', async () => {
    await expect(errorOf(setup().service.reorder({ position: 'SIDEBAR', ids: [] }, NOW))).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});
