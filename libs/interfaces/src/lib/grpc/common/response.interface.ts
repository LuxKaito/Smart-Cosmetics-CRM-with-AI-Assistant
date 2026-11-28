import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';

/** Khuôn phản hồi của mọi lời gọi gRPC: `code` là "OK" hoặc mã lỗi, `data` vắng mặt khi lỗi. */
export class GrpcResponse<T> {
  code: string;
  data?: T;
  error: string;

  constructor(data: Partial<GrpcResponse<T>>) {
    this.code = data.code ?? HTTP_MESSAGE.OK;
    this.data = data.data;
    this.error = data.error ?? '';
  }

  static success<T>(data?: T) {
    return new GrpcResponse<T>({ code: HTTP_MESSAGE.OK, data });
  }

  static failure<T>(code: string, error = '') {
    return new GrpcResponse<T>({ code, error });
  }
}
