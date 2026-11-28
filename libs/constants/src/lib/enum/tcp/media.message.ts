// Thông điệp TCP do dịch vụ media nhận.
export enum MEDIA {
  UPLOAD_FILE = 'media.upload_file',
  DESTROY_FILE = 'media.destroy_file',
  /** Đọc nội dung một tệp media lưu trên R2 (BFF dùng để phát tại /files). */
  GET_FILE = 'media.get_file',
}
