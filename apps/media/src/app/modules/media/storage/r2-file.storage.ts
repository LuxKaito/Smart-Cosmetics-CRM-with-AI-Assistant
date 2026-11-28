import { Logger } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { randomBytes } from 'crypto';
import { FileContent, FileStorage, StoredFile, StoreFileInput } from './file-storage.interface';
import { buildPublicId } from '../utils/file-path.util';
import { buildFileUrl, R2Credentials } from '../utils/storage-driver.util';

type S3Like = Pick<S3Client, 'send'>;

const isMissingObject = (error: unknown): boolean => {
  const name = (error as { name?: string })?.name;
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404;
};

/**
 * Lưu tệp trên Cloudflare R2 (API tương thích S3), bucket RIÊNG TƯ dùng chung với chatbot. Tệp của cửa hàng nằm dưới
 * thư mục `R2_PREFIX` (mặc định `shop`), mã tệp có dạng `<thư mục>/<tên>-<ngẫu nhiên>.<đuôi>`;
 * URL là `${BFF_PUBLIC_URL}/<prefix>/files/<mã tệp>`: BFF đọc tệp qua media rồi phát lại, trình duyệt không cần
 * quyền vào bucket.
 */
export class R2FileStorage implements FileStorage {
  readonly driver = 'r2' as const;
  private readonly logger = new Logger(R2FileStorage.name);
  private readonly prefix: string;

  constructor(
    private readonly credentials: R2Credentials,
    private readonly bffPublicUrl: string,
    private readonly globalPrefix: string,
    private readonly client: S3Like = new S3Client({
      region: 'auto',
      endpoint: `https://${credentials.ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: credentials.ACCESS_KEY_ID, secretAccessKey: credentials.SECRET_ACCESS_KEY },
    }),
  ) {
    this.prefix = credentials.PREFIX.replace(/^\/+|\/+$/g, '');
    this.logger.log(`Lưu tệp trên R2: bucket ${credentials.BUCKET}, thư mục ${this.prefix || '(gốc)'}`);
  }

  /** Khoá thật trên bucket. */
  keyOf(publicId: string): string {
    return this.prefix ? `${this.prefix}/${publicId}` : publicId;
  }

  async store(input: StoreFileInput): Promise<StoredFile> {
    // 16 byte ngẫu nhiên: mã tệp không đoán được, vì /files là đường công khai.
    const publicId = buildPublicId(input.folder, input.fileName, input.type.extension, randomBytes(16).toString('hex'));
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.credentials.BUCKET,
        Key: this.keyOf(publicId),
        Body: input.content,
        ContentType: input.type.mimeType,
        // Tên tệp ngẫu nhiên nên nội dung không bao giờ đổi: cho phép lưu đệm lâu.
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    return { publicId, url: buildFileUrl(this.bffPublicUrl, this.globalPrefix, publicId) };
  }

  async destroy(publicId: string): Promise<boolean> {
    const target = { Bucket: this.credentials.BUCKET, Key: this.keyOf(publicId) };
    try {
      await this.client.send(new HeadObjectCommand(target));
    } catch (error) {
      if (isMissingObject(error)) return false;
      throw error;
    }
    await this.client.send(new DeleteObjectCommand(target));
    return true;
  }

  async read(publicId: string): Promise<FileContent | null> {
    try {
      const object = await this.client.send(
        new GetObjectCommand({ Bucket: this.credentials.BUCKET, Key: this.keyOf(publicId) }),
      );
      const bytes = await object.Body?.transformToByteArray();
      if (!bytes) return null;
      return {
        content: Buffer.from(bytes),
        mimeType: object.ContentType ?? 'application/octet-stream',
        modifiedAt: object.LastModified ?? new Date(0),
      };
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  }
}
