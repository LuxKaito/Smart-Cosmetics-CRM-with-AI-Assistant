import * as authorizer from './tcp/authorizer.message';
import * as booking from './tcp/booking.message';
import * as catalog from './tcp/catalog.message';
import * as media from './tcp/media.message';
import * as order from './tcp/order.message';
import * as pdf from './tcp/pdf.message';
import * as user from './tcp/user.message';

/**
 * Tên thông điệp TCP, dạng <dịch vụ>.<đối tượng>.<hành động>. Dùng: TCP_REQUEST_MESSAGE.CATALOG.PRODUCT_GET_LIST.
 * Mỗi dịch vụ khai enum của mình trong enum/tcp/<dịch vụ>.message.ts; file này chỉ gộp lại.
 */
export const TCP_REQUEST_MESSAGE = {
  ...authorizer,
  ...booking,
  ...catalog,
  ...media,
  ...order,
  ...pdf,
  ...user,
};
