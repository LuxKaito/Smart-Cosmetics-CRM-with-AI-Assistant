import { Not, Repository } from 'typeorm';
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
    createdAt: new Date('2026-11-28T01:00:00.000Z'),
    updatedAt: new Date('2026-11-28T01:00:00.000Z'),
    ...over,
  });

/** Kho giả: chỉ những hàm PostService gọi tới. */
const setup = (stored: Post | null = post()) => {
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
  };
  return { service: new PostService(repo as unknown as Repository<Post>), repo, builder };
};

describe('PostService', () => {
  it('danh sách công khai không lọc loại thì bỏ trang chính sách (POLICY)', async () => {
    const { service, repo } = setup(post({ status: 'PUBLISHED' }));

    await service.getPublicList({});
    await service.getPublicList({ category: 'POLICY' });

    expect(repo.findAndCount.mock.calls[0][0].where).toEqual({ status: 'PUBLISHED', type: Not('POLICY') });
    expect(repo.findAndCount.mock.calls[1][0].where).toEqual({ status: 'PUBLISHED', type: 'POLICY' });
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
});
