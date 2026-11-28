/** Khoá Cloudflare R2 của media (đọc từ `R2_*` trong .env). */
export interface R2Credentials {
  ACCOUNT_ID: string;
  BUCKET: string;
  ACCESS_KEY_ID: string;
  SECRET_ACCESS_KEY: string;
  /** Thư mục của cửa hàng trong bucket dùng chung với chatbot. */
  PREFIX: string;
}

const trimSlashes = (value: string): string => value.replace(/^\/+|\/+$/g, '');

/** URL công khai của tệp: BFF phát lại tại /files/<mã tệp> (bucket R2 để riêng tư). */
export const buildFileUrl = (bffPublicUrl: string, globalPrefix: string, publicId: string): string =>
  `${bffPublicUrl.replace(/\/+$/, '')}/${trimSlashes(globalPrefix)}/files/${publicId}`;
