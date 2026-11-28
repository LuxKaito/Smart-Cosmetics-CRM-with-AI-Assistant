import { checkUpload, detectFileType } from './file-type.util';

// Dựng tệp giả từ mảng số: @types/node 22.0 chưa khớp kiểu Buffer với TypeScript 6 nên tránh Buffer.concat.
const fileOf = (head: number[] | string, padding = 32) =>
  Buffer.from([
    ...(typeof head === 'string' ? Array.from(head, (char) => char.charCodeAt(0)) : head),
    ...new Array<number>(padding).fill(0),
  ]);
const JPEG = fileOf([0xff, 0xd8, 0xff, 0xe0]);
const PNG = fileOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF = fileOf('GIF89a');
const WEBP = fileOf([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const PDF = fileOf('%PDF-1.7\n');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

describe('detectFileType', () => {
  it('nhận ra loại tệp theo các byte đầu, không theo tên hay MIME người dùng khai', () => {
    expect(detectFileType(JPEG)).toEqual({ mimeType: 'image/jpeg', extension: 'jpg' });
    expect(detectFileType(PNG)).toEqual({ mimeType: 'image/png', extension: 'png' });
    expect(detectFileType(GIF)).toEqual({ mimeType: 'image/gif', extension: 'gif' });
    expect(detectFileType(WEBP)).toEqual({ mimeType: 'image/webp', extension: 'webp' });
    expect(detectFileType(PDF)).toEqual({ mimeType: 'application/pdf', extension: 'pdf' });
  });

  it('trả null với nội dung không thuộc danh sách cho phép', () => {
    expect(detectFileType(HTML)).toBeNull();
    expect(detectFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(detectFileType(Buffer.alloc(0))).toBeNull();
  });
});

describe('checkUpload', () => {
  const maxBytes = 1024;

  it('chấp nhận tệp đúng loại, đúng kích thước', () => {
    expect(checkUpload({ content: PNG, mimeType: 'image/png', maxBytes })).toEqual({
      ok: true,
      type: { mimeType: 'image/png', extension: 'png' },
    });
  });

  it('coi image/jpg là image/jpeg', () => {
    expect(checkUpload({ content: JPEG, mimeType: 'image/jpg', maxBytes }).ok).toBe(true);
  });

  it('từ chối tệp rỗng', () => {
    expect(checkUpload({ content: Buffer.alloc(0), mimeType: 'image/png', maxBytes })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_REQUIRED',
    });
  });

  it('từ chối tệp quá lớn', () => {
    const big = fileOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], maxBytes);
    expect(checkUpload({ content: big, mimeType: 'image/png', maxBytes })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_TOO_LARGE',
    });
  });

  it('từ chối khi nội dung không khớp MIME đã khai (HTML đội lốt ảnh)', () => {
    expect(checkUpload({ content: HTML, mimeType: 'image/png', maxBytes })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_TYPE_NOT_ALLOWED',
    });
    expect(checkUpload({ content: PDF, mimeType: 'image/png', maxBytes })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_TYPE_NOT_ALLOWED',
    });
  });

  it('từ chối MIME ngoài danh sách dù nội dung hợp lệ', () => {
    expect(checkUpload({ content: PNG, mimeType: 'image/svg+xml', maxBytes })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_TYPE_NOT_ALLOWED',
    });
  });

  it('giới hạn theo danh sách loại riêng của nơi gọi (ví dụ BFF chỉ nhận ảnh)', () => {
    const onlyImages = ['image/jpeg', 'image/png'];
    expect(checkUpload({ content: PDF, mimeType: 'application/pdf', maxBytes, allowed: onlyImages })).toEqual({
      ok: false,
      error: 'MEDIA_FILE_TYPE_NOT_ALLOWED',
    });
  });
});
