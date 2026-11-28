// Mã lỗi của media, pdf-generator, mail, ai. Thêm mã mới ngay trong file này.
export const MEDIA_ERRORS = {
  MEDIA_UPLOAD_FAILED: 'Tải tệp lên thất bại.',
  MEDIA_FILE_REQUIRED: 'Chưa có tệp nào được gửi lên.',
  MEDIA_FILE_TOO_LARGE: 'Tệp vượt quá kích thước cho phép.',
  MEDIA_FILE_TYPE_NOT_ALLOWED: 'Loại tệp không được hỗ trợ hoặc nội dung tệp không khớp với loại đã khai.',
  MEDIA_IMAGE_ONLY: 'Chỉ nhận tệp ảnh JPG, PNG, WEBP hoặc GIF.',
  MEDIA_INVALID_PATH: 'Đường dẫn hoặc thư mục của tệp không hợp lệ.',
  MEDIA_FILE_NOT_FOUND: 'Không tìm thấy tệp.',
  MEDIA_DELETE_FAILED: 'Xoá tệp thất bại.',
  PDF_INVOICE_INVALID: 'Dữ liệu hoá đơn không hợp lệ.',
  PDF_RENDER_FAILED: 'Không tạo được tệp PDF.',
} as const;
