import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { firstValueFrom } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { SepayWebhookDto } from '@common/interfaces/gateway/payment/payment.dto';
import { SepayTransferReceivedTcpRequest, SepayTransferReceivedTcpResponse } from '@common/interfaces/tcp/payment';
import { OrderClient } from '../../order/client/order.client';
import { SepaySignatureGuard } from '../guards/sepay-signature.guard';

/** Bản tin gốc để lưu đối soát; đọc từ đúng các byte đã kiểm chữ ký. */
const rawPayload = (request: RawBodyRequest<Request>, fallback: SepayWebhookDto): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(request.rawBody?.toString('utf8') ?? '');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // Thân đã qua ValidationPipe nên chắc chắn là JSON; nhánh này chỉ để an toàn.
  }
  return { ...fallback };
};

/**
 * Webhook "có tiền vào" của SePay (mục 9 của tài liệu thiết kế). Công khai, xác thực bằng chữ ký HMAC.
 * Mọi kết cục nghiệp vụ (trùng, chưa khớp, bỏ qua, đã ghi nhận) đều trả đúng `{ "success": true }` mã 200, không bọc
 * khuôn, vì SePay coi phản hồi khác là lỗi và gửi lại. Sai chữ ký, sai dạng: 401/400. Dịch vụ order không trả lời: 503,
 * để SePay gửi lại sau (ghi nhận là idempotent theo sepay_id nên gửi lại không gây ghi hai lần).
 * Không tính vào giới hạn `default` theo IP: mọi webhook đến từ vài địa chỉ của SePay, một đợt chuyển khoản dồn dập sẽ bị
 * 429 và SePay phải gửi lại; route đã được xác thực bằng chữ ký HMAC (SepaySignatureGuard).
 */
@ApiExcludeController()
@Controller('webhooks')
@Authorization({ secured: false })
@SkipThrottle()
export class SepayWebhookController {
  constructor(private readonly orderClient: OrderClient) {}

  @Post('sepay')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SepaySignatureGuard)
  async receive(
    @Body() body: SepayWebhookDto,
    @Req() request: RawBodyRequest<Request>,
    @Res() response: Response,
    @ProcessId() processId: string,
  ): Promise<object> {
    await firstValueFrom(
      this.orderClient.send<SepayTransferReceivedTcpResponse, SepayTransferReceivedTcpRequest>(
        TCP_REQUEST_MESSAGE.PAYMENT.SEPAY_TRANSFER_RECEIVED,
        { transfer: body, raw: rawPayload(request, body) },
        processId,
      ),
    );
    // Tự ghi phản hồi để ExceptionInterceptor không gắn thêm processID/duration vào thân.
    response.status(HttpStatus.OK).json({ success: true });
    return {};
  }
}
