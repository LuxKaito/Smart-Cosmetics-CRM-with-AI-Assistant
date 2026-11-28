import { buildPublicId, isValidPublicId, normalizeFolder } from './file-path.util';

describe('normalizeFolder', () => {
  it('dùng thư mục mặc định khi không truyền', () => {
    expect(normalizeFolder(undefined)).toBe('uploads');
    expect(normalizeFolder('  ')).toBe('uploads');
  });

  it('giữ thư mục hợp lệ, kể cả thư mục con', () => {
    expect(normalizeFolder('invoices')).toBe('invoices');
    expect(normalizeFolder('content/banners')).toBe('content/banners');
  });

  it.each(['../etc', 'a/../b', '/abs', 'a//b', 'C:\\temp', 'a\\b', '.hidden', 'có dấu', 'a/b/c/d'])(
    'từ chối thư mục "%s"',
    (folder) => {
      expect(normalizeFolder(folder)).toBeNull();
    },
  );
});

describe('buildPublicId', () => {
  it('ghép thư mục, tên không dấu, chuỗi ngẫu nhiên và đuôi theo loại tệp', () => {
    expect(buildPublicId('products', 'Ảnh Son Môi Đỏ.JPG', 'jpg', 'abc123')).toBe('products/anh-son-moi-do-abc123.jpg');
  });

  it('không tin đuôi tệp người dùng gửi', () => {
    expect(buildPublicId('invoices', 'hoa-don.exe', 'pdf', 'ff00')).toBe('invoices/hoa-don-ff00.pdf');
  });

  it('tên rỗng hoặc toàn ký tự lạ thì dùng tên mặc định, tên dài bị cắt', () => {
    expect(buildPublicId('uploads', '???.png', 'png', 'r1')).toBe('uploads/file-r1.png');
    const id = buildPublicId('uploads', 'a'.repeat(300) + '.png', 'png', 'r1');
    expect(id.length).toBeLessThan(100);
    expect(isValidPublicId(id)).toBe(true);
  });
});

describe('isValidPublicId', () => {
  it.each(['products/anh-abc123.jpg', 'invoices/DH000123-ff00.pdf', 'content/banners/tet-2027-1a2b.webp'])(
    'chấp nhận "%s"',
    (publicId) => {
      expect(isValidPublicId(publicId)).toBe(true);
    },
  );

  it.each([
    '',
    'a.jpg',
    '../secret.txt',
    'products/../../.env',
    'products/..%2F..%2F.env',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'products\\..\\x.jpg',
    'products//x.jpg',
    'products/.env',
    'products/x',
    'products/x.jpg\u0000.png',
    'products/' + 'x'.repeat(300) + '.jpg',
  ])('từ chối "%s"', (publicId) => {
    expect(isValidPublicId(publicId)).toBe(false);
  });
});
