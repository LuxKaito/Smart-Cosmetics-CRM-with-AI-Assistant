// Hợp đồng TCP của media.

export interface UploadFileTcpRequest {
  fileName: string;
  /** Nội dung tệp mã hoá base64. */
  contentBase64: string;
  mimeType: string;
  /** Thư mục con, ví dụ "invoices", "products", "content". */
  folder?: string;
}

export interface UploadFileTcpResponse {
  url: string;
  /** Mã để xoá tệp về sau. */
  publicId: string;
}

export interface DestroyFileTcpRequest {
  publicId: string;
}
