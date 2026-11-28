import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { CookieNames, MetadataKeys } from '@common/constants/common.constant';

export interface AuthorizationOptions {
  /** true: bắt buộc đăng nhập, thiếu hoặc sai token thì 401. */
  secured: boolean;
  /**
   * true (chỉ có nghĩa khi secured = false): nếu request có token hợp lệ thì vẫn gắn người dùng vào request,
   * không có thì đi tiếp như khách vãng lai. Dùng cho giỏ hàng, chatbot, danh sách đánh giá.
   */
  optional?: boolean;
}

/** Khai báo yêu cầu đăng nhập của một route. UserGuard (libs/guards) đọc metadata này. */
export const Authorization = ({ secured, optional = false }: AuthorizationOptions) => {
  const decorators: Array<ClassDecorator | MethodDecorator> = [
    SetMetadata(MetadataKeys.SECURED, secured),
    SetMetadata(MetadataKeys.OPTIONAL_AUTH, optional),
  ];
  if (secured) decorators.push(ApiCookieAuth(CookieNames.ACCESS_TOKEN));
  return applyDecorators(...decorators);
};
