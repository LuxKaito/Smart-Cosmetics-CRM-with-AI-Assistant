import { RpcException } from '@nestjs/microservices';
import { IsNull, LessThanOrEqual, Not, Or, Repository } from 'typeorm';
import { Post } from '../entities/post.entity';
import { PostService } from './post.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền repository giả.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const post = (over: Partial<Post> = {}): Post =>
  Object.assign(new Post(), {
    id: '5',
    type: 'NEWS',
    title: 'Bài nháp',
    slug: 'bai-nhap',
    excerpt: null,
    content: 'Nội dung văn bản',
    contentFormat: 'TEXT',
    thumbnailUrl: '/a.png',
    slogan: null,
    metaDescription: null,
    detailImages: [],
    status: 'DRAFT',
    authorUserId: null,
    publishedAt: null,
    pinnedOrder: null,
    createdAt: new Date('2026-11-28T01:00:00.000Z'),
    updatedAt: new Date('2026-11-28T01:00:00.000Z'),
    ...over,
  });

const NOW = new Date('2026-11-29T05:00:00.000Z');
const PUBLIC_NOW = Or(IsNull(), LessThanOrEqual(NOW));

/** Payload lỗi do rpcError() ném ra: { code, statusCode, details }. */
const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as RpcException).getError() as { code: string; statusCode: number; details?: unknown };
  }
  throw new Error('không ném lỗi');
};

/**
 * Kho giả: chỉ những hàm PostService gọi tới.
 * @param listed các bài `find` trả về (setPins đọc các bài được ghim theo id)
 */
const setup = (stored: Post | null = post(), listed: Post[] = []) => {
  const tx = { update: jest.fn(async () => ({ affected: 1 })) };
  const builder = {
    select: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([stored ? [stored] : [], stored ? 1 : 0]),
  };
  const repo = {
    findAndCount: jest.fn().mockResolvedValue([stored ? [stored] : [], stored ? 1 : 0]),
    createQueryBuilder: jest.fn(() => builder),
    findOneBy: jest.fn().mockResolvedValue(stored),
    existsBy: jest.fn().mockResolvedValue(false),
    save: jest.fn(async (entity: Post) => entity),
    find: jest.fn(async () => listed),
    count: jest.fn().mockResolvedValue(3),
    manager: { transaction: jest.fn(async (work: (manager: typeof tx) => Promise<unknown>) => work(tx)) },
  };
  return { service: new PostService(repo as unknown as Repository<Post>), repo, builder, tx };
};

describe('PostService', () => {
  it('danh sách công khai không lọc loại thì bỏ trang chính sách (POLICY); bỏ bài lên lịch chưa tới giờ', async () => {
    const { service, repo } = setup(post({ status: 'PUBLISHED' }));

    await service.getPublicList({}, NOW);
    await service.getPublicList({ category: 'POLICY' }, NOW);

    expect(repo.findAndCount.mock.calls[0][0].where).toEqual({
      status: 'PUBLISHED',
      type: Not('POLICY'),
      publishedAt: PUBLIC_NOW,
    });
    expect(repo.findAndCount.mock.calls[1][0].where).toEqual({
      status: 'PUBLISHED',
      type: 'POLICY',
      publishedAt: PUBLIC_NOW,
    });
    expect(repo.findAndCount.mock.calls[0][0].order).toEqual({ publishedAt: 'DESC', id: 'DESC' });
  });

  it('chi tiết công khai: bài lên lịch chưa tới giờ thì như không có', async () => {
    const { service, repo } = setup(null);

    await expect(errorOf(service.getBySlug(' Bai-Moi ', NOW))).resolves.toMatchObject({ code: 'POST_NOT_FOUND' });
    expect(repo.findOneBy).toHaveBeenCalledWith({ slug: 'bai-moi', status: 'PUBLISHED', publishedAt: PUBLIC_NOW });
  });

  it('pinned=true: chỉ bài ghim đang hiện, theo pinnedOrder', async () => {
    const { service, repo } = setup(
      post({ status: 'PUBLISHED', publishedAt: new Date('2026-11-01T00:00:00.000Z'), pinnedOrder: 0 }),
    );

    const result = await service.getPublicList({ pinned: true }, NOW);

    expect(repo.findAndCount.mock.calls[0][0].where).toEqual({
      status: 'PUBLISHED',
      type: Not('POLICY'),
      publishedAt: PUBLIC_NOW,
      pinnedOrder: Not(IsNull()),
    });
    expect(repo.findAndCount.mock.calls[0][0].order).toEqual({ pinnedOrder: 'ASC', id: 'ASC' });
    expect(result.items[0]).toMatchObject({ pinnedOrder: 0, displayStatus: 'PUBLISHED' });
  });

  it.each([
    ['SCHEDULED', ['post.status = :status', { status: 'PUBLISHED' }], ['post.publishedAt > :now', { now: NOW }]],
    [
      'PUBLISHED',
      ['post.status = :status', { status: 'PUBLISHED' }],
      ['(post.publishedAt IS NULL OR post.publishedAt <= :now)', { now: NOW }],
    ],
  ])('lọc quản trị status=%s', async (status, statusClause, timeClause) => {
    const { service, builder } = setup();

    await service.getAdminList({ status }, NOW);

    expect(builder.andWhere.mock.calls).toEqual(expect.arrayContaining([statusClause, timeClause]));
  });

  it('lọc quản trị status=DRAFT không thêm điều kiện thời gian', async () => {
    const { service, builder } = setup();

    await service.getAdminList({ status: 'draft' }, NOW);

    expect(builder.andWhere.mock.calls).toEqual([['post.status = :status', { status: 'DRAFT' }]]);
  });

  it('danh sách quản trị không đọc và không trả nội dung bài', async () => {
    const { service, builder } = setup();

    const result = await service.getAdminList({ page: 1, limit: 10 });

    const columns: string[] = builder.select.mock.calls[0][0];
    expect(columns).not.toContain('post.content');
    expect(columns).not.toContain('post.detailImages');
    expect(columns).toEqual(expect.arrayContaining(['post.title', 'post.contentFormat', 'post.metaDescription']));
    expect(result.items[0]).not.toHaveProperty('content');
  });

  it('lấy theo id trả cả bản nháp kèm nội dung cho form sửa', async () => {
    const { service } = setup();

    const { post: dto } = await service.getAdminById('5');

    expect(dto).toMatchObject({ _id: '5', status: 'DRAFT', content: 'Nội dung văn bản', contentFormat: 'TEXT' });
  });

  it('id không hợp lệ hoặc không có bài thì báo không tìm thấy', async () => {
    await expect(setup(null).service.getAdminById('5')).rejects.toBeDefined();
    await expect(setup().service.getAdminById('abc')).rejects.toBeDefined();
  });

  it('sửa bài HTML mà không gửi contentFormat: nội dung mới vẫn được lọc', async () => {
    const { service } = setup(post({ contentFormat: 'HTML', content: '<p>Cũ</p>' }));

    const { post: dto } = await service.update({ id: '5', payload: { content: '<p>Mới</p><script>x()</script>' } });

    expect(dto).toMatchObject({ contentFormat: 'HTML', content: '<p>Mới</p>' });
  });

  it('chỉ đổi định dạng sang HTML: lọc nội dung đang lưu', async () => {
    const { service } = setup(post({ content: '<p onclick="x()">Cũ</p><script>x()</script>' }));

    const { post: dto } = await service.update({ id: '5', payload: { contentFormat: 'HTML' } });

    expect(dto).toMatchObject({ contentFormat: 'HTML', content: '<p>Cũ</p>' });
  });

  it('thumbnailUrl: null xoá ảnh bìa', async () => {
    const { service } = setup();

    const { post: dto } = await service.update({ id: '5', payload: { thumbnailUrl: null } });

    expect(dto.thumbnailUrl).toBeNull();
  });

  it('tạo bài HTML: lưu nội dung đã lọc và định dạng HTML', async () => {
    const { service, repo } = setup();
    const create = jest.fn((data: Partial<Post>) => post({ ...data, id: '9' }));
    Object.assign(repo, { create });

    await service.create({
      authorUserId: '1',
      payload: { type: 'NEWS', title: 'Bài mới', content: '<p>A</p><img src="x" onerror="y">', contentFormat: 'HTML' },
    });

    expect(create.mock.calls[0][0]).toMatchObject({ contentFormat: 'HTML', content: '<p>A</p>' });
  });

  it('tạo bài PUBLISHED kèm ngày đăng tương lai: giữ nguyên ngày đó (lên lịch)', async () => {
    const { service, repo } = setup();
    const create = jest.fn((data: Partial<Post>) => post({ ...data, id: '9' }));
    Object.assign(repo, { create });

    const { post: dto } = await service.create({
      authorUserId: '1',
      payload: {
        type: 'NEWS',
        title: 'Bài hẹn giờ',
        content: 'Nội dung',
        status: 'PUBLISHED',
        publishedAt: '2099-12-24T01:00:00.000Z',
      },
    });

    expect(create.mock.calls[0][0].publishedAt).toEqual(new Date('2099-12-24T01:00:00.000Z'));
    expect(dto).toMatchObject({ status: 'PUBLISHED', displayStatus: 'SCHEDULED' });
  });

  it.each([
    ['gỡ đăng (về DRAFT)', { status: 'DRAFT' }],
    ['đổi sang trang chính sách', { type: 'POLICY' }],
    ['dời ngày đăng sang tương lai', { publishedAt: '2099-01-01T00:00:00.000Z' }],
  ])('%s thì bỏ ghim', async (_label, payload) => {
    const pinned = post({ status: 'PUBLISHED', publishedAt: new Date('2026-11-01T00:00:00.000Z'), pinnedOrder: 3 });
    const { service } = setup(pinned);

    const { post: dto } = await service.update({ id: '5', payload });

    expect(dto.pinnedOrder).toBeNull();
  });

  it('sửa bài đang ghim mà vẫn đăng thì giữ ghim', async () => {
    const pinned = post({ status: 'PUBLISHED', publishedAt: new Date('2026-11-01T00:00:00.000Z'), pinnedOrder: 3 });
    const { service } = setup(pinned);

    const { post: dto } = await service.update({ id: '5', payload: { title: 'Tên mới' } });

    expect(dto.pinnedOrder).toBe(3);
  });
});

describe('PostService.setPins', () => {
  const published = (id: string, over: Partial<Post> = {}) =>
    post({ id, status: 'PUBLISHED', publishedAt: new Date('2026-11-01T00:00:00.000Z'), ...over });

  it('ghi pinnedOrder 0,1 theo thứ tự gửi và xoá ghim của bài khác, trong một transaction', async () => {
    const { service, repo, tx } = setup(null, [published('2'), published('1')]);

    const { items } = await service.setPins({ ids: ['1', '2'] }, NOW);

    expect(repo.manager.transaction).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls).toEqual([
      [Post, { pinnedOrder: Not(IsNull()) }, { pinnedOrder: null }],
      [Post, { id: '1' }, { pinnedOrder: 0 }],
      [Post, { id: '2' }, { pinnedOrder: 1 }],
    ]);
    expect(items.map((item) => [item._id, item.pinnedOrder])).toEqual([
      ['1', 0],
      ['2', 1],
    ]);
  });

  it('danh sách rỗng thì bỏ hết ghim', async () => {
    const { service, tx } = setup(null, []);

    await expect(service.setPins({ ids: [] }, NOW)).resolves.toEqual({ items: [] });
    expect(tx.update.mock.calls).toEqual([[Post, { pinnedOrder: Not(IsNull()) }, { pinnedOrder: null }]]);
  });

  it.each([
    ['9 bài', Array.from({ length: 9 }, (_, i) => String(i + 1)), []],
    ['trùng bài', ['1', '1'], [published('1')]],
    ['id không hợp lệ', ['abc'], []],
    ['bài không tồn tại', ['1', '2'], [published('1')]],
    ['bài nháp', ['1'], [published('1', { status: 'DRAFT' })]],
    ['trang chính sách', ['1'], [published('1', { type: 'POLICY' })]],
    ['bài lên lịch chưa tới giờ', ['1'], [published('1', { publishedAt: new Date('2026-12-01T00:00:00.000Z') })]],
  ])('%s thì POST_PINS_INVALID (400), không ghi gì', async (_label, ids, listed) => {
    const { service, repo } = setup(null, listed as Post[]);

    await expect(errorOf(service.setPins({ ids: ids as string[] }, NOW))).resolves.toMatchObject({
      code: 'POST_PINS_INVALID',
      statusCode: 400,
    });
    expect(repo.manager.transaction).not.toHaveBeenCalled();
  });

  it('ids không phải mảng thì POST_PINS_INVALID', async () => {
    await expect(
      errorOf(setup().service.setPins({ ids: 'abc' } as unknown as { ids: string[] }, NOW)),
    ).resolves.toMatchObject({ code: 'POST_PINS_INVALID' });
  });

  it('đếm số bài đang ghim', async () => {
    const { service, repo } = setup();

    await expect(service.countPins()).resolves.toBe(3);
    expect(repo.count).toHaveBeenCalledWith({ where: { pinnedOrder: Not(IsNull()) } });
  });
});
