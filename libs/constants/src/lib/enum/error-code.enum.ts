import { BOOKING_ERRORS } from './error/booking.error';
import { CATALOG_ERRORS } from './error/catalog.error';
import { COMMON_ERRORS } from './error/common.error';
import { MEDIA_ERRORS } from './error/media.error';
import { ORDER_ERRORS } from './error/order.error';
import { USER_ERRORS } from './error/user.error';

/**
 * Mọi mã lỗi nghiệp vụ và thông báo tiếng Việt mà BFF trả ở trường message. Frontend nhận mã ở data.code.
 * Mỗi dịch vụ khai mã của mình trong enum/error/<miền>.error.ts; file này chỉ gộp lại.
 */
export const ERROR_MESSAGES = {
  ...COMMON_ERRORS,
  ...CATALOG_ERRORS,
  ...ORDER_ERRORS,
  ...USER_ERRORS,
  ...MEDIA_ERRORS,
  ...BOOKING_ERRORS,
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

/** Dùng như enum: ERROR_CODE.PRODUCT_NOT_FOUND === 'PRODUCT_NOT_FOUND'. */
export const ERROR_CODE = Object.fromEntries(Object.keys(ERROR_MESSAGES).map((code) => [code, code])) as {
  [K in ErrorCode]: K;
};

export const isErrorCode = (value: unknown): value is ErrorCode =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, value);
