import { normalizeBannerInput, normalizePostInput, parseBannerPosition, parsePostType } from './content-input.util';

describe('parsePostType', () => {
  it('nhận mã loại bài không phân biệt hoa thường, bỏ khoảng trắng hai đầu', () => {
    expect(parsePostType('NEWS')).toBe('NEWS');
    expect(parsePostType('review')).toBe('REVIEW');
    expect(parsePostType(' News ')).toBe('NEWS');
    expect(parsePostType('POLICY')).toBe('POLICY');
    expect(parsePostType('policy')).toBe('POLICY');
  });

  it('không còn nhận tên hiển thị hay slug tiếng Việt cũ: trả null (danh sách rỗng)', () => {
    for (const alias of [
      'tin-tuc',
      'tin-tuc-luxberry',
      'Tin tức LuxBerry',
      'review-my-pham',
      'Review mỹ phẩm',
      'reviews',
      'chinh-sach',
    ]) {
      expect(parsePostType(alias)).toBeNull();
    }
  });

  it('bỏ trống thì không lọc (undefined); giá trị lạ thì null để bên gọi trả danh sách rỗng', () => {
    expect(parsePostType(undefined)).toBeUndefined();
    expect(parsePostType('  ')).toBeUndefined();
    expect(parsePostType('khuyen-mai')).toBeNull();
  });
});

describe('parseBannerPosition', () => {
  it('nhận HERO, BRAND, PROMO không phân biệt hoa thường', () => {
    expect(parseBannerPosition('hero')).toBe('HERO');
    expect(parseBannerPosition('PROMO')).toBe('PROMO');
    expect(parseBannerPosition('bestseller')).toBe('BESTSELLER');
    expect(parseBannerPosition('hot')).toBe('HOT');
    expect(parseBannerPosition(undefined)).toBeUndefined();
    expect(parseBannerPosition('SIDEBAR')).toBeNull();
  });
});

describe('normalizePostInput: tạo mới', () => {
  const valid = { type: 'NEWS', title: 'Thông báo nghỉ lễ', content: 'Nội dung\nhai dòng', status: 'PUBLISHED' };

  it('nhận payload của form quản trị và điền giá trị mặc định', () => {
    const { value, errors } = normalizePostInput(valid, { partial: false });

    expect(errors).toEqual([]);
    expect(value).toMatchObject({
      type: 'NEWS',
      title: 'Thông báo nghỉ lễ',
      content: 'Nội dung\nhai dòng',
      status: 'PUBLISHED',
      excerpt: null,
      contentFormat: 'TEXT',
      thumbnailUrl: null,
      slogan: null,
      metaDescription: null,
      detailImages: [],
    });
  });

  it('bài HTML được lọc ngay khi ghi: bỏ <script>, onerror, javascript:', () => {
    const { value, errors } = normalizePostInput(
      {
        ...valid,
        contentFormat: 'html',
        content:
          '<p>Xin chào</p><script>alert(1)</script><img src="/a.png" onerror="alert(1)"><a href="javascript:alert(1)">x</a>',
      },
      { partial: false },
    );

    expect(errors).toEqual([]);
    expect(value.contentFormat).toBe('HTML');
    expect(value.content).toBe('<p>Xin chào</p><img src="/a.png" /><a>x</a>');
  });

  it('bài TEXT giữ nguyên văn bản, kể cả ký tự giống thẻ', () => {
    const { value } = normalizePostInput({ ...valid, content: 'Giá <300k> & còn hàng' }, { partial: false });
    expect(value).toMatchObject({ contentFormat: 'TEXT', content: 'Giá <300k> & còn hàng' });
  });

  it('nhận metaDescription tối đa 300 ký tự', () => {
    expect(normalizePostInput({ ...valid, metaDescription: ' Mô tả SEO ' }, { partial: false }).value).toMatchObject({
      metaDescription: 'Mô tả SEO',
    });
    expect(
      normalizePostInput({ ...valid, metaDescription: 'x'.repeat(301) }, { partial: false }).errors.some((error) =>
        error.startsWith('metaDescription'),
      ),
    ).toBe(true);
  });

  it('không gửi trạng thái thì là bản nháp', () => {
    expect(
      normalizePostInput({ type: 'review', title: 'Bài mới', content: 'x' }, { partial: false }).value,
    ).toMatchObject({ type: 'REVIEW', status: 'DRAFT' });
  });

  it('gộp khoảng trắng ở tiêu đề, nhận tên trường thay thế summary và imageUrl', () => {
    const { value } = normalizePostInput(
      {
        ...valid,
        title: '  Thông  báo ',
        summary: ' Tóm tắt ',
        imageUrl: '/images/a.png',
        detailImages: ['https://cdn/1.png', ''],
      },
      { partial: false },
    );

    expect(value).toMatchObject({
      title: 'Thông báo',
      excerpt: 'Tóm tắt',
      thumbnailUrl: '/images/a.png',
      detailImages: ['https://cdn/1.png'],
    });
  });

  it('đọc ngày đăng dạng ISO', () => {
    const { value } = normalizePostInput({ ...valid, publishedAt: '2026-04-01T00:00:00+07:00' }, { partial: false });
    expect(value.publishedAt?.toISOString()).toBe('2026-03-31T17:00:00.000Z');
  });

  it.each([
    ['thiếu loại bài', { title: 'Bài', content: 'x' }, 'type'],
    ['loại bài lạ', { ...valid, type: 'PROMO' }, 'type'],
    ['thiếu tiêu đề', { type: 'NEWS', content: 'x' }, 'title'],
    ['thiếu nội dung', { type: 'NEWS', title: 'Bài viết' }, 'content'],
    ['nội dung chỉ có khoảng trắng', { ...valid, content: '   ' }, 'content'],
    ['trạng thái lạ', { ...valid, status: 'HIDDEN' }, 'status'],
    ['slug có dấu', { ...valid, slug: 'thông-báo' }, 'slug'],
    ['ảnh đại diện không phải đường dẫn', { ...valid, thumbnailUrl: 'javascript:alert(1)' }, 'thumbnailUrl'],
    ['ngày đăng sai', { ...valid, publishedAt: 'hôm qua' }, 'publishedAt'],
    ['detailImages không phải mảng', { ...valid, detailImages: 'a.png' }, 'detailImages'],
    ['định dạng nội dung lạ', { ...valid, contentFormat: 'MARKDOWN' }, 'contentFormat'],
    ['HTML trống của trình soạn', { ...valid, contentFormat: 'HTML', content: '<p></p>' }, 'content'],
    ['HTML chỉ có script', { ...valid, contentFormat: 'HTML', content: '<script>alert(1)</script>' }, 'content'],
  ])('báo lỗi khi %s', (_label, payload, field) => {
    const { errors } = normalizePostInput(payload, { partial: false });
    expect(errors.some((error) => error.startsWith(field))).toBe(true);
  });
});

describe('normalizePostInput: sửa một phần', () => {
  it('chỉ trả trường được gửi; chuỗi rỗng xoá trường tuỳ chọn; slug rỗng giữ slug cũ', () => {
    expect(normalizePostInput({ status: 'DRAFT' }, { partial: true })).toEqual({
      value: { status: 'DRAFT' },
      errors: [],
    });
    expect(normalizePostInput({ excerpt: '', thumbnailUrl: '', slug: '' }, { partial: true }).value).toEqual({
      excerpt: null,
      thumbnailUrl: null,
    });
  });

  it('thumbnailUrl: null xoá ảnh bìa; không gửi trường thì giữ ảnh cũ', () => {
    expect(normalizePostInput({ thumbnailUrl: null }, { partial: true }).value).toEqual({ thumbnailUrl: null });
    expect(normalizePostInput({ title: 'Tiêu đề mới' }, { partial: true }).value).not.toHaveProperty('thumbnailUrl');
  });

  it('không gửi contentFormat thì nội dung mới theo định dạng đang lưu: bài HTML vẫn được lọc', () => {
    const { value } = normalizePostInput(
      { content: '<p>Mới</p><script>x</script>' },
      { partial: true, currentFormat: 'HTML' },
    );
    expect(value).toEqual({ content: '<p>Mới</p>' });
  });

  it('không tự điền contentFormat khi sửa một phần', () => {
    expect(normalizePostInput({ content: 'Văn bản' }, { partial: true, currentFormat: 'TEXT' }).value).toEqual({
      content: 'Văn bản',
    });
  });

  it('vẫn kiểm tra trường được gửi', () => {
    expect(normalizePostInput({ title: '' }, { partial: true }).errors).toHaveLength(1);
    expect(normalizePostInput({ content: '' }, { partial: true }).errors).toHaveLength(1);
  });
});

describe('normalizeBannerInput', () => {
  const valid = {
    title: 'Black Friday',
    imageUrl: '/banner/black-friday.png',
    position: 'hero',
    sortOrder: 0,
    isActive: true,
  };

  it('nhận payload của form quản trị', () => {
    expect(normalizeBannerInput({ ...valid, linkUrl: '/products?search=MD%20Care' }, { partial: false })).toEqual({
      value: {
        title: 'Black Friday',
        imageUrl: '/banner/black-friday.png',
        publicId: null,
        mobileImageUrl: null,
        linkUrl: '/products?search=MD%20Care',
        position: 'HERO',
        sortOrder: 0,
        isActive: true,
        startsAt: null,
        endsAt: null,
        caption: null,
      },
      errors: [],
    });
  });

  it('điền mặc định: thứ tự 0, đang bật, không có liên kết, không hẹn giờ', () => {
    const { value } = normalizeBannerInput(
      { title: ' Ưu đãi ', imageUrl: 'https://cdn/x.png', position: 'PROMO' },
      { partial: false },
    );
    expect(value).toEqual({
      title: 'Ưu đãi',
      imageUrl: 'https://cdn/x.png',
      publicId: null,
      mobileImageUrl: null,
      linkUrl: null,
      position: 'PROMO',
      sortOrder: 0,
      isActive: true,
      startsAt: null,
      endsAt: null,
      caption: null,
    });
  });

  it('nhận giờ bắt đầu, kết thúc (ISO) và dòng chữ nhỏ của thẻ HOT', () => {
    const { value, errors } = normalizeBannerInput(
      {
        ...valid,
        position: 'HOT',
        startsAt: '2026-12-01T00:00:00+07:00',
        endsAt: '2026-12-31T17:00:00.000Z',
        caption: '  Chăm sóc da  ',
      },
      { partial: false },
    );
    expect(errors).toEqual([]);
    expect(value).toMatchObject({
      position: 'HOT',
      startsAt: new Date('2026-11-30T17:00:00.000Z'),
      endsAt: new Date('2026-12-31T17:00:00.000Z'),
      caption: 'Chăm sóc da',
    });
  });

  it('sửa: gửi null hoặc chuỗi rỗng thì bỏ hẹn giờ, bỏ dòng chữ nhỏ', () => {
    expect(normalizeBannerInput({ startsAt: null, endsAt: '', caption: '' }, { partial: true })).toEqual({
      value: { startsAt: null, endsAt: null, caption: null },
      errors: [],
    });
  });

  it.each([
    ['thiếu tiêu đề', { imageUrl: '/a.png', position: 'HERO' }, 'title'],
    ['tiêu đề chỉ có khoảng trắng', { ...valid, title: '   ' }, 'title'],
    ['tiêu đề quá dài', { ...valid, title: 'a'.repeat(256) }, 'title'],
    ['giờ bắt đầu sai định dạng', { ...valid, startsAt: 'mai' }, 'startsAt'],
    ['giờ kết thúc không phải chuỗi', { ...valid, endsAt: true }, 'endsAt'],
    ['dòng chữ nhỏ quá dài', { ...valid, caption: 'a'.repeat(121) }, 'caption'],
    ['thiếu ảnh', { title: 'A', position: 'HERO' }, 'imageUrl'],
    ['ảnh không phải đường dẫn', { ...valid, imageUrl: 'abc' }, 'imageUrl'],
    ['ảnh điện thoại không phải đường dẫn', { ...valid, mobileImageUrl: 'data:image/png;base64,AA' }, 'mobileImageUrl'],
    ['ảnh điện thoại quá dài', { ...valid, mobileImageUrl: `/${'a'.repeat(1000)}` }, 'mobileImageUrl'],
    ['vị trí lạ', { ...valid, position: 'SIDEBAR' }, 'position'],
    ['thứ tự âm', { ...valid, sortOrder: -1 }, 'sortOrder'],
    ['liên kết là javascript:', { ...valid, linkUrl: 'javascript:alert(1)' }, 'linkUrl'],
    ['isActive không phải boolean', { ...valid, isActive: 'on' }, 'isActive'],
  ])('báo lỗi khi %s', (_label, payload, field) => {
    const { errors } = normalizeBannerInput(payload, { partial: false });
    expect(errors.some((error) => error.startsWith(field))).toBe(true);
  });

  it('sửa một phần: chỉ trả trường được gửi', () => {
    expect(normalizeBannerInput({ isActive: false }, { partial: true })).toEqual({
      value: { isActive: false },
      errors: [],
    });
    expect(normalizeBannerInput({ linkUrl: '' }, { partial: true }).value).toEqual({ linkUrl: null });
    expect(normalizeBannerInput({ mobileImageUrl: '' }, { partial: true }).value).toEqual({ mobileImageUrl: null });
    expect(normalizeBannerInput({ mobileImageUrl: ' https://cdn/m.webp ' }, { partial: true }).value).toEqual({
      mobileImageUrl: 'https://cdn/m.webp',
    });
    expect(normalizeBannerInput({ title: '' }, { partial: true }).errors).toHaveLength(1);
  });
});
