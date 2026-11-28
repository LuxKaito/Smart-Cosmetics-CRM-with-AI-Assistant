import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { R2FileStorage } from './r2-file.storage';

/** Bucket giả trong bộ nhớ, trả lời các lệnh S3 mà R2FileStorage dùng. */
const fakeBucket = () => {
  const objects = new Map<string, { body: Buffer; type?: string }>();
  const missing = () => Object.assign(new Error('missing'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  const send = jest.fn(async (command: unknown) => {
    const input = (command as { input: { Key: string; Body?: Buffer; ContentType?: string } }).input;
    if (command instanceof PutObjectCommand) {
      objects.set(input.Key, { body: input.Body as Buffer, type: input.ContentType });
      return {};
    }
    const object = objects.get(input.Key);
    if (command instanceof HeadObjectCommand) {
      if (!object) throw Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
      return {};
    }
    if (command instanceof GetObjectCommand) {
      if (!object) throw missing();
      return {
        Body: { transformToByteArray: async () => new Uint8Array(object.body) },
        ContentType: object.type,
        LastModified: new Date('2026-11-28T00:00:00Z'),
      };
    }
    if (command instanceof DeleteObjectCommand) {
      objects.delete(input.Key);
      return {};
    }
    throw new Error('lệnh không hỗ trợ');
  });
  return { objects, send };
};

const credentials = {
  ACCOUNT_ID: 'acc',
  BUCKET: 'luxberry',
  ACCESS_KEY_ID: 'id',
  SECRET_ACCESS_KEY: 'secret',
  PREFIX: '/shop/',
};

describe('R2FileStorage', () => {
  it('lưu dưới thư mục shop/, URL phát qua BFF', async () => {
    const bucket = fakeBucket();
    const storage = new R2FileStorage(credentials, 'http://localhost:3300/', 'api/v1', bucket);
    const stored = await storage.store({
      folder: 'content',
      fileName: 'Ảnh bìa.png',
      content: Buffer.from('png'),
      type: { mimeType: 'image/png', extension: 'png' },
    });

    expect(stored.publicId).toMatch(/^content\/anh-bia-[0-9a-f]{32}\.png$/);
    expect(stored.url).toBe(`http://localhost:3300/api/v1/files/${stored.publicId}`);
    expect([...bucket.objects.keys()]).toEqual([`shop/${stored.publicId}`]);
    expect(bucket.objects.get(`shop/${stored.publicId}`)?.type).toBe('image/png');
  });

  it('đọc lại nội dung và loại tệp; tệp không có thì trả null', async () => {
    const bucket = fakeBucket();
    bucket.objects.set('shop/invoices/dh001-abc.pdf', { body: Buffer.from('%PDF-'), type: 'application/pdf' });
    const storage = new R2FileStorage(credentials, 'http://x', 'api/v1', bucket);

    const file = await storage.read('invoices/dh001-abc.pdf');
    expect(file?.content.toString()).toBe('%PDF-');
    expect(file?.mimeType).toBe('application/pdf');
    expect(await storage.read('invoices/khong-co.pdf')).toBeNull();
  });

  it('xoá trả true; xoá lại (hoàn tác saga lặp) trả false, không lỗi', async () => {
    const bucket = fakeBucket();
    bucket.objects.set('shop/products/a.jpg', { body: Buffer.from('x') });
    const storage = new R2FileStorage(credentials, 'http://x', 'api/v1', bucket);

    await expect(storage.destroy('products/a.jpg')).resolves.toBe(true);
    await expect(storage.destroy('products/a.jpg')).resolves.toBe(false);
    expect(bucket.objects.size).toBe(0);
  });

  it('lỗi khác "không có tệp" thì ném ra cho người gọi', async () => {
    const storage = new R2FileStorage(credentials, 'http://x', 'api/v1', {
      send: jest.fn(async () => {
        throw Object.assign(new Error('denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });
      }),
    });
    await expect(storage.read('products/a.jpg')).rejects.toThrow('denied');
  });
});
