import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { bffAiConfig } from '../ai.config';
import { ChatbotIdentity } from '../providers/chatbot-token.provider';
import { isValidGuestId, newGuestId } from '../utils/ai-proxy.util';

/** Xác định chatbot sẽ thấy người gọi là ai: khách hàng (mã KH) hay khách vãng lai (mã phiên trong cookie). */
@Injectable()
export class AiIdentityService {
  constructor(@Inject(bffAiConfig.KEY) private readonly config: ConfigType<typeof bffAiConfig>) {}

  /** Mã phiên khách vãng lai đang nằm trong cookie, hoặc null nếu chưa có hay sai dạng. */
  guestIdOf(request: Request): string | null {
    const value = (request.cookies as Record<string, unknown> | undefined)?.[this.config.guestCookieName];
    return isValidGuestId(value) ? value : null;
  }

  /**
   * Khách đã đăng nhập dùng mã khách hàng. Mọi trường hợp còn lại (chưa đăng nhập; quản trị viên, nhân viên không có
   * mã khách) là khách vãng lai với mã phiên giữ trong cookie httpOnly; chưa có cookie thì sinh mã mới và đặt cookie.
   */
  resolve(request: Request, response: Response, user: AuthorizedUser | null): ChatbotIdentity {
    if (user?.customerCode) return { customerCode: user.customerCode };

    const existing = this.guestIdOf(request);
    if (existing) return { guestId: existing };

    const guestId = newGuestId();
    // path "/": để luồng đăng nhập (module auth) cũng đọc được cookie khi cần chuyển kết quả phân tích da vào tài khoản.
    response.cookie(this.config.guestCookieName, guestId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      maxAge: this.config.guestCookieMaxAgeMs,
      path: '/',
    });
    return { guestId };
  }
}
