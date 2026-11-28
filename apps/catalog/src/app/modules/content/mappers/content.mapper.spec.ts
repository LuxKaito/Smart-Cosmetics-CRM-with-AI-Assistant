import { Banner } from '../entities/banner.entity';
import { Post } from '../entities/post.entity';
import { toBannerResponse, toPostResponse } from './content.mapper';

const post = (over: Partial<Post> = {}): Post =>
  Object.assign(new Post(), {
    id: '7',
    type: 'REVIEW',
    title: 'Toner Pad Là Gì?',
    slug: 'toner-pad-la-gi',
    excerpt: 'Tóm tắt',
    content: 'Dòng 1\nDòng 2',
    contentFormat: 'TEXT',
    thumbnailUrl: '/images/editorial/luxberry-review-01.png',
    slogan: 'Dịu da • Cân bằng',
    metaDescription: 'Mô tả SEO',
    detailImages: ['https://cdn/1.webp'],
    status: 'PUBLISHED',
    authorUserId: '900001',
    publishedAt: new Date('2026-05-29T17:00:00.000Z'),
    createdAt: new Date('2026-11-27T01:00:00.000Z'),
    updatedAt: new Date('2026-11-27T02:00:00.000Z'),
    ...over,
  });

describe('toPostResponse', () => {
  it('trả đủ nội dung và ảnh trong bài ở API chi tiết và quản trị, tên trường như frontend đọc', () => {
    expect(toPostResponse(post(), { withBody: true })).toEqual({
      _id: '7',
      type: 'REVIEW',
      title: 'Toner Pad Là Gì?',
      slug: 'toner-pad-la-gi',
      excerpt: 'Tóm tắt',
      content: 'Dòng 1\nDòng 2',
      contentFormat: 'TEXT',
      thumbnailUrl: '/images/editorial/luxberry-review-01.png',
      slogan: 'Dịu da • Cân bằng',
      metaDescription: 'Mô tả SEO',
      detailImages: ['https://cdn/1.webp'],
      status: 'PUBLISHED',
      publishedAt: '2026-05-29T17:00:00.000Z',
      createdAt: '2026-11-27T01:00:00.000Z',
      updatedAt: '2026-11-27T02:00:00.000Z',
    });
  });

  it('danh sách (công khai và quản trị) bỏ nội dung và ảnh trong bài cho phản hồi gọn', () => {
    const dto = toPostResponse(post(), { withBody: false });

    expect(dto).not.toHaveProperty('content');
    expect(dto).not.toHaveProperty('detailImages');
    expect(dto).toMatchObject({ excerpt: 'Tóm tắt', contentFormat: 'TEXT', metaDescription: 'Mô tả SEO' });
  });

  it('dòng cũ chưa có cột mới thì coi là TEXT, không có mô tả SEO', () => {
    const dto = toPostResponse(post({ contentFormat: undefined, metaDescription: undefined }), { withBody: true });
    expect(dto).toMatchObject({ contentFormat: 'TEXT', metaDescription: null });
  });

  it('bản nháp chưa có ngày xuất bản; không để lộ mã người viết', () => {
    const dto = toPostResponse(post({ status: 'DRAFT', publishedAt: null }), { withBody: true });

    expect(dto.publishedAt).toBeNull();
    expect(JSON.stringify(dto)).not.toContain('900001');
  });
});

describe('toBannerResponse', () => {
  it('đổi liên kết rỗng thành chuỗi rỗng như frontend chờ', () => {
    const banner = Object.assign(new Banner(), {
      id: '3',
      title: 'Black Friday',
      imageUrl: '/banner/black-friday.png',
      publicId: null,
      linkUrl: null,
      position: 'HERO',
      sortOrder: 2,
      isActive: true,
      createdAt: new Date('2026-11-27T01:00:00.000Z'),
      updatedAt: new Date('2026-11-27T01:00:00.000Z'),
    });

    expect(toBannerResponse(banner)).toEqual({
      _id: '3',
      title: 'Black Friday',
      imageUrl: '/banner/black-friday.png',
      publicId: null,
      linkUrl: '',
      position: 'HERO',
      sortOrder: 2,
      isActive: true,
      createdAt: '2026-11-27T01:00:00.000Z',
      updatedAt: '2026-11-27T01:00:00.000Z',
    });
  });
});
