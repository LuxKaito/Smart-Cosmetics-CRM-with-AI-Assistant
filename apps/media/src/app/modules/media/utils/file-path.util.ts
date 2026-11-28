import { slugify } from '@common/utils/string.util';

/** Thư mục dùng khi nơi gọi không chỉ định. */
export const DEFAULT_FOLDER = 'uploads';

const MAX_PUBLIC_ID_LENGTH = 200;
const MAX_NAME_LENGTH = 60;
/** Một đoạn thư mục: chữ thường, số, gạch; bắt đầu bằng chữ hoặc số nên không thể là "." hay "..". */
const FOLDER_SEGMENT = /^[a-z0-9][a-z0-9_-]{0,39}$/;
/** Tên tệp: phần tên rồi đúng một đuôi. Cho phép chữ hoa vì tên hoá đơn mang mã đơn (DH000123). */
const FILE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}\.[a-z0-9]{2,5}$/;
const DIRECTORY_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

/**
 * Chuẩn hoá thư mục con do nơi gọi truyền ("invoices", "content/banners").
 * @returns null khi thư mục sai dạng; nơi gọi phải báo lỗi chứ không tự sửa, để lỗi gõ nhầm không bị che.
 */
export const normalizeFolder = (folder: string | undefined | null): string | null => {
  const value = (folder ?? '').trim();
  if (!value) return DEFAULT_FOLDER;
  const segments = value.split('/');
  if (segments.length > 3 || !segments.every((segment) => FOLDER_SEGMENT.test(segment))) return null;
  return segments.join('/');
};

/**
 * Mã tệp = "<thư mục>/<tên không dấu>-<chuỗi ngẫu nhiên>.<đuôi>".
 * Đuôi lấy từ loại tệp đã nhận diện bằng nội dung, không lấy từ tên người dùng gửi.
 * Chuỗi ngẫu nhiên vừa tránh trùng tên vừa làm đường dẫn không đoán được (hoá đơn có thông tin cá nhân).
 */
export const buildPublicId = (folder: string, fileName: string, extension: string, random: string): string => {
  const baseName = fileName.replace(/\.[^./\\]*$/, '');
  const slug = slugify(baseName).slice(0, MAX_NAME_LENGTH).replace(/-+$/, '') || 'file';
  return `${folder}/${slug}-${random}.${extension}`;
};

/** Mã tệp hợp lệ: ít nhất một thư mục, mọi đoạn chỉ gồm ký tự an toàn, không có đoạn rỗng, "." hay "..". */
export const isValidPublicId = (publicId: unknown): publicId is string => {
  if (typeof publicId !== 'string' || !publicId || publicId.length > MAX_PUBLIC_ID_LENGTH) return false;
  const segments = publicId.split('/');
  if (segments.length < 2 || segments.length > 4) return false;
  const fileName = segments[segments.length - 1];
  return FILE_SEGMENT.test(fileName) && segments.slice(0, -1).every((segment) => DIRECTORY_SEGMENT.test(segment));
};
