import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { MetadataKeys } from '@common/constants/common.constant';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { guardException } from '@common/guards/utils/access-decision.util';
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { BffBookingConfig, bffBookingConfig } from '../client/bff-booking.config';
import { CustomerDirectoryService } from '../services/customer-directory.service';
import { bearerTokenOf, verifyChatbotCustomerToken } from '../utils/chatbot-customer-token.util';

/** Khoá trên request nơi guard gắn hồ sơ khách đã xác minh. */
export const CHATBOT_CUSTOMER_KEY = 'chatbotCustomer';

type GuardedRequest = {
  headers?: Record<string, string | string[] | undefined>;
  [MetadataKeys.PROCESS_ID]?: string;
  [CHATBOT_CUSTOMER_KEY]?: CustomerSummaryTcpResponse;
};

/**
 * Cửa vào `/internal/booking/*` (chatbot gọi thay khách). Chatbot chuyển tiếp CHÍNH token khách mà authorizer đã ký
 * cho chatbot theo yêu cầu của BFF (HS256, `CHATBOT_JWT_SECRET`, `iss` / `aud` như cấu hình); guard:
 * 1. xác minh chữ ký, hạn, `iss`, `aud`, và đó là token khách đã đăng nhập (không `role`, `sub` không phải `guest:…`);
 * 2. lấy mã khách từ `sub` rồi tra user-access: không còn tài khoản thì 401, tài khoản bị khoá thì 403.
 * Không đọc bất kỳ header tự khai nào (`X-Customer-Code`…): mã khách CHỈ đến từ token đã xác minh.
 *
 * Đường này nằm sau cùng cổng với tunnel công khai (cosmetics-tunnel → bff:3300), nhưng chỉ ai cầm token do authorizer
 * ký bằng khoá dùng chung mới qua được; token đó chỉ thay mặt đúng một khách và hết hạn sau CHATBOT_TOKEN_TTL_SECONDS.
 *
 * Guard chạy trước ExceptionInterceptor nên lỗi được dựng sẵn đúng khuôn `{ success: false, message, data: { code } }`
 * bằng guardException.
 */
@Injectable()
export class ChatbotCustomerGuard implements CanActivate {
  private readonly logger = new Logger(ChatbotCustomerGuard.name);

  constructor(
    @Inject(bffBookingConfig.KEY) private readonly config: BffBookingConfig,
    private readonly customers: CustomerDirectoryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const processId = request[MetadataKeys.PROCESS_ID];

    const verified = verifyChatbotCustomerToken(bearerTokenOf(request.headers?.['authorization']), {
      secret: this.config.chatbotJwtSecret,
      issuer: this.config.chatbotJwtIssuer,
      audience: this.config.chatbotJwtAudience,
    });
    // Kiểm bằng `in` vì BFF biên dịch không bật strictNullChecks, khi đó TypeScript không thu hẹp kiểu theo `ok`.
    if ('reason' in verified) {
      if (verified.reason === 'not_configured') {
        this.logger.error('Thiếu CHATBOT_JWT_SECRET nên mọi yêu cầu /internal/booking/* đều bị từ chối.');
      } else if (verified.reason !== 'missing') {
        this.logger.warn(`Từ chối token chatbot ở /internal/booking: ${verified.reason}`);
      }
      const code = verified.reason === 'missing' ? ERROR_CODE.AUTH_REQUIRED : ERROR_CODE.INVALID_TOKEN;
      throw guardException(HttpStatus.UNAUTHORIZED, code, processId);
    }

    const { customerCode } = verified as { ok: true; customerCode: string };

    let customer: CustomerSummaryTcpResponse | null;
    try {
      customer = await this.customers.findByCode(customerCode, processId);
    } catch (error) {
      this.logger.error(`Không tra được khách ${customerCode}: ${(error as Error)?.message ?? String(error)}`);
      throw guardException(HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODE.SERVICE_UNAVAILABLE, processId);
    }
    if (!customer) throw guardException(HttpStatus.UNAUTHORIZED, ERROR_CODE.INVALID_TOKEN, processId);
    if (customer.isBlocked) throw guardException(HttpStatus.FORBIDDEN, ERROR_CODE.USER_BLOCKED, processId);

    request[CHATBOT_CUSTOMER_KEY] = customer;
    return true;
  }
}

/** Hồ sơ khách mà ChatbotCustomerGuard đã xác minh. Chỉ dùng ở route gắn `@UseGuards(ChatbotCustomerGuard)`. */
export const ChatbotCustomer = createParamDecorator((_: unknown, ctx: ExecutionContext): CustomerSummaryTcpResponse => {
  const customer = ctx.switchToHttp().getRequest<GuardedRequest>()[CHATBOT_CUSTOMER_KEY];
  if (!customer) throw new UnauthorizedException();
  return customer;
});
