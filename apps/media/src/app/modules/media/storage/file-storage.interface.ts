import { DetectedFileType } from '../utils/file-type.util';

/** Token inject của nơi lưu tệp (Cloudflare R2). */
export const FILE_STORAGE = Symbol('FILE_STORAGE');

export interface StoreFileInput {
  /** Thư mục con đã chuẩn hoá. */
  folder: string;
  /** Tên tệp gốc, chỉ dùng để đặt tên dễ đọc. */
  fileName: string;
  content: Buffer;
  /** Loại tệp đã nhận diện từ nội dung. */
  type: DetectedFileType;
}

export interface StoredFile {
  url: string;
  publicId: string;
}

export interface FileContent {
  content: Buffer;
  mimeType: string;
  modifiedAt: Date;
}

export interface FileStorage {
  readonly driver: 'r2';
  store(input: StoreFileInput): Promise<StoredFile>;
  /** @returns false khi tệp không còn; không coi là lỗi để lời gọi hoàn tác của saga lặp lại được */
  destroy(publicId: string): Promise<boolean>;
  /** @returns null khi không có tệp */
  read(publicId: string): Promise<FileContent | null>;
}
