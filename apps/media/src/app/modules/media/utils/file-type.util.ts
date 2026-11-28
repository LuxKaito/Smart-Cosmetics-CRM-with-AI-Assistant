export interface DetectedFileType {
  mimeType: string;
  extension: string;
}

export type UploadCheckError = 'MEDIA_FILE_REQUIRED' | 'MEDIA_FILE_TOO_LARGE' | 'MEDIA_FILE_TYPE_NOT_ALLOWED';

export type UploadCheckResult = { ok: true; type: DetectedFileType } | { ok: false; error: UploadCheckError };

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/**
 * Loại tệp dịch vụ nhận: ảnh (sản phẩm, bài viết, banner) và PDF (hoá đơn).
 * Không nhận SVG và HTML vì trình duyệt chạy mã lệnh trong các tệp đó khi mở từ cùng tên miền.
 */
export const ALLOWED_MIME_TYPES = [...IMAGE_MIME_TYPES, 'application/pdf'];

const startsWith = (content: Buffer, signature: number[], offset = 0): boolean =>
  content.length >= offset + signature.length && signature.every((byte, index) => content[offset + index] === byte);

const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

/** Nhận diện loại tệp bằng chữ ký ở các byte đầu. Tên tệp và MIME do người dùng khai đều giả được. */
export const detectFileType = (content: Buffer): DetectedFileType | null => {
  if (startsWith(content, [0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', extension: 'jpg' };
  if (startsWith(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mimeType: 'image/png', extension: 'png' };
  if (startsWith(content, ascii('GIF87a')) || startsWith(content, ascii('GIF89a')))
    return { mimeType: 'image/gif', extension: 'gif' };
  if (startsWith(content, ascii('RIFF')) && startsWith(content, ascii('WEBP'), 8))
    return { mimeType: 'image/webp', extension: 'webp' };
  if (startsWith(content, ascii('%PDF-'))) return { mimeType: 'application/pdf', extension: 'pdf' };
  return null;
};

const normalizeMimeType = (mimeType: string): string => {
  const value = (mimeType ?? '').split(';')[0].trim().toLowerCase();
  return value === 'image/jpg' || value === 'image/pjpeg' ? 'image/jpeg' : value;
};

/**
 * Kiểm một tệp tải lên: có nội dung, không quá lớn, thuộc danh sách cho phép và nội dung khớp MIME đã khai.
 * @param allowed danh sách MIME của riêng nơi gọi (BFF chỉ nhận ảnh); mặc định là mọi loại dịch vụ nhận
 */
export const checkUpload = (input: {
  content: Buffer;
  mimeType: string;
  maxBytes: number;
  allowed?: string[];
}): UploadCheckResult => {
  const { content, maxBytes, allowed = ALLOWED_MIME_TYPES } = input;
  if (!content?.length) return { ok: false, error: 'MEDIA_FILE_REQUIRED' };
  if (content.length > maxBytes) return { ok: false, error: 'MEDIA_FILE_TOO_LARGE' };

  const declared = normalizeMimeType(input.mimeType);
  const detected = detectFileType(content);
  if (!detected || detected.mimeType !== declared || !allowed.includes(detected.mimeType)) {
    return { ok: false, error: 'MEDIA_FILE_TYPE_NOT_ALLOWED' };
  }
  return { ok: true, type: detected };
};
