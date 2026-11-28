import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  CreateChatbotTokenTcpRequest,
  CreateChatbotTokenTcpResponse,
} from '@common/interfaces/tcp/contracts/authorizer.contract';
import { bffAiConfig } from '../ai.config';
import { TokenCache } from '../utils/token-cache';

/**
 * Danh tính mà chatbot nhìn thấy: khách đã đăng nhập (mã KH), khách vãng lai (mã phiên trong cookie), hoặc nhân viên
 * cửa hàng (users.id của user-access, dùng cho trang lịch hẹn của nhân viên).
 */
export type ChatbotIdentity = { customerCode: string } | { guestId: string } | { staffUserId: string };

/** Giá trị `sub` của token, cũng là khoá của bộ đệm. Ba tiền tố khác nhau nên token của ba loại không lẫn được. */
export const identityKey = (identity: ChatbotIdentity): string => {
  if ('customerCode' in identity) return identity.customerCode;
  if ('staffUserId' in identity) return `staff:${identity.staffUserId}`;
  return `guest:${identity.guestId}`;
};

/** Yêu cầu gửi authorizer ứng với một danh tính; mỗi yêu cầu chỉ mang đúng một loại. */
export const tokenRequestOf = (identity: ChatbotIdentity): CreateChatbotTokenTcpRequest => {
  if ('customerCode' in identity) return { customerCode: identity.customerCode };
  if ('staffUserId' in identity) return { staffUserId: identity.staffUserId };
  return { guestId: identity.guestId };
};

/** Nhãn dùng trong log: không ghi mã phiên của khách vãng lai. */
const identityLabel = (identity: ChatbotIdentity): string =>
  'guestId' in identity ? 'khách vãng lai' : identityKey(identity);

/**
 * Nguồn token dùng để gọi chatbot. Tách thành lớp trừu tượng để phần chuyển tiếp không biết token từ đâu ra;
 * bản chạy thật duy nhất là AuthorizerChatbotTokenProvider. BFF không ký token chatbot: khoá dùng chung
 * (`CHATBOT_JWT_SECRET`) chỉ được BFF dùng để XÁC MINH token khách mà chatbot chuyển tiếp ở `/internal/booking/*`.
 */
export abstract class ChatbotTokenProvider {
  abstract getToken(identity: ChatbotIdentity, processId?: string): Promise<string>;
  /** Bỏ token đang lưu của một danh tính (chatbot vừa từ chối token đó). */
  abstract invalidate(identity: ChatbotIdentity): void;
}

const AUTHORIZER_TIMEOUT_MS = 5000;
const MAX_CACHED_IDENTITIES = 5000;

/** Xin authorizer ký token HS256 qua TCP (AUTHORIZER.CREATE_CHATBOT_TOKEN) và giữ trong bộ nhớ tới gần hạn. */
@Injectable()
export class AuthorizerChatbotTokenProvider extends ChatbotTokenProvider {
  private readonly logger = new Logger(AuthorizerChatbotTokenProvider.name);
  private readonly cache: TokenCache;
  /** Các lời xin token đang chạy, để nhiều yêu cầu đồng thời của một khách chỉ gọi authorizer một lần. */
  private readonly pending = new Map<string, Promise<string>>();

  constructor(
    @Inject(TCP_SERVICES.AUTHORIZER_SERVICE) private readonly authorizerClient: TcpClient,
    @Inject(bffAiConfig.KEY) config: ConfigType<typeof bffAiConfig>,
  ) {
    super();
    this.cache = new TokenCache({
      marginMs: config.tokenRefreshMarginSeconds * 1000,
      maxEntries: MAX_CACHED_IDENTITIES,
    });
  }

  getToken(identity: ChatbotIdentity, processId?: string): Promise<string> {
    const key = identityKey(identity);
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve(cached);

    const running = this.pending.get(key);
    if (running) return running;

    const request = this.requestToken(identity, key, processId).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }

  invalidate(identity: ChatbotIdentity): void {
    this.cache.delete(identityKey(identity));
  }

  private async requestToken(identity: ChatbotIdentity, key: string, processId?: string): Promise<string> {
    const data = tokenRequestOf(identity);
    const response = await firstValueFrom(
      this.authorizerClient
        .send<CreateChatbotTokenTcpResponse, CreateChatbotTokenTcpRequest>(
          TCP_REQUEST_MESSAGE.AUTHORIZER.CREATE_CHATBOT_TOKEN,
          { data, processId },
        )
        .pipe(timeout(AUTHORIZER_TIMEOUT_MS)),
    );
    const result = response?.data;
    if (!result?.token) throw new Error('authorizer không trả token chatbot');
    this.cache.set(key, result.token, Number(result.expiresIn) || 0);
    this.logger.debug(`Đã lấy token chatbot cho ${identityLabel(identity)}`);
    return result.token;
  }
}
