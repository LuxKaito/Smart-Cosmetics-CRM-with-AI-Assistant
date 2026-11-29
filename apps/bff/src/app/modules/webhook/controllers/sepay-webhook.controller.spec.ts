import { SepayWebhookController } from './sepay-webhook.controller';

// OrderClient kéo theo cấu hình TCP; ở đây chỉ đọc metadata của lớp.
jest.mock('../../order/client/order.client', () => ({ OrderClient: class {} }));

describe('SepayWebhookController', () => {
  it('không bị giới hạn tần suất `default` theo IP (đã xác thực bằng chữ ký HMAC)', () => {
    // Khoá metadata mà @SkipThrottle() ghi: THROTTLER:SKIP + tên throttler.
    expect(Reflect.getMetadata('THROTTLER:SKIPdefault', SepayWebhookController)).toBe(true);
  });
});
