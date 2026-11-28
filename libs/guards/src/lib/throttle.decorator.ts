import { Throttle } from '@nestjs/throttler';
import { THROTTLER_NAME, ThrottlerConfiguration } from '@common/configuration/throttler.config';

// Giới hạn đọc từ biến môi trường một lần lúc nạp mã, giống mọi lớp Configuration khác.
const config = new ThrottlerConfiguration();

/**
 * Mức chặt cho đăng nhập và các API dễ bị lạm dụng (gửi lại thư xác thực, đăng ký): mặc định 10 lần/phút mỗi IP,
 * chỉnh bằng THROTTLE_LOGIN_LIMIT và THROTTLE_LOGIN_TTL_SECONDS. Gắn lên route hoặc cả controller.
 */
export const LoginThrottle = () =>
  Throttle({ [THROTTLER_NAME.LOGIN]: { limit: config.LOGIN_LIMIT, ttl: config.LOGIN_TTL } });

/**
 * Mức riêng cho nhóm /ai/*: mặc định 20 lần/phút mỗi IP, chỉnh bằng THROTTLE_AI_LIMIT và THROTTLE_AI_TTL_SECONDS.
 * Gắn lên controller của nhóm /ai; muốn mức khác cho một route thì dùng thẳng `@Throttle({ ai: { limit, ttl } })`.
 */
export const AiThrottle = () => Throttle({ [THROTTLER_NAME.AI]: { limit: config.AI_LIMIT, ttl: config.AI_TTL } });
