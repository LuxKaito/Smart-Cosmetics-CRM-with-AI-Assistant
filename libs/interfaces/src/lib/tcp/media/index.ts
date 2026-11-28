import { DestroyFileTcpRequest, UploadFileTcpRequest, UploadFileTcpResponse } from '../contracts/media.contract';

// Kiểu TCP của media. Ba kiểu đầu là hợp đồng với nhóm khác (contracts/media.contract.ts), giữ nguyên dạng.
export type { DestroyFileTcpRequest, UploadFileTcpRequest, UploadFileTcpResponse };

/** media.destroy_file trả về mã tệp đã xoá; xoá tệp không còn tồn tại vẫn thành công để lời gọi hoàn tác lặp lại được. */
export interface DestroyFileTcpResponse {
  publicId: string;
  deleted: boolean;
}

/** media.get_file: chỉ có nghĩa khi media lưu tệp trên ổ đĩa. */
export interface GetFileTcpRequest {
  publicId: string;
}

export interface GetFileTcpResponse {
  /** Nội dung tệp mã hoá base64. */
  contentBase64: string;
  mimeType: string;
  size: number;
  /** ISO; BFF dùng làm Last-Modified. */
  modifiedAt: string;
}
