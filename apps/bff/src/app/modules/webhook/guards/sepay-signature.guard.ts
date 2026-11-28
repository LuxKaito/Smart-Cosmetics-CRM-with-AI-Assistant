import { CanActivate, ExecutionContext, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODE, ERROR_MESSAGES } from '@common/constants/enum/error-code.enum';
import { BffOrderConfig, bffOrderConfig } from '../../order/client/bff-order.config';
import { verifySepayApiKey, verifySepaySignature } from '../utils/sepay-signature.util';

const header = (request: Request, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Chỉ cho qua bản tin SePay có chữ ký HMAC-SHA256 hợp lệ (header X-SePay-Signature, X-SePay-Timestamp) và lệch giờ
 * không quá `SEPAY_WEBHOOK_TOLERANCE_SECONDS`, hoặc mang đúng khoá ở kiểu "API Key" (`Authorization: Apikey <khoá>`). Chữ ký được tính trên `req.rawBody` (main.ts đã bật `rawBody: true`).
 * Guard chạy trước interceptor nên lỗi ở đây là HttpException thường; SePay chỉ cần biết là không phải 2xx.
 */
@Injectable()
export class SepaySignatureGuard implements CanActivate {
  private readonly logger = new Logger(SepaySignatureGuard.name);

  constructor(@Inject(bffOrderConfig.KEY) private readonly config: BffOrderConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RawBodyRequest<Request>>();
    // Bản tin đã mang chữ ký thì chỉ xét chữ ký, không lùi về kiểu API Key (giống cách làm của dự án CN1N).
    const signature = header(request, 'x-sepay-signature');
    const result =
      signature !== undefined
        ? verifySepaySignature({
            key: this.config.sepayWebhookKey,
            signature,
            timestamp: header(request, 'x-sepay-timestamp'),
            rawBody: request.rawBody,
            toleranceSeconds: this.config.sepayToleranceSeconds,
          })
        : verifySepayApiKey(this.config.sepayWebhookKey, header(request, 'authorization'));
    if (!('reason' in result)) return true;

    this.logger.warn(`Từ chối webhook SePay: ${result.reason}`);
    const code = result.reason === 'EXPIRED' ? ERROR_CODE.SEPAY_REQUEST_EXPIRED : ERROR_CODE.SEPAY_INVALID_SIGNATURE;
    throw new UnauthorizedException({ success: false, message: ERROR_MESSAGES[code], data: { code } });
  }
}
