import { Controller, Delete, Get, Param, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AiThrottle } from '@common/guards/throttle.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AiAccountEmailBodyDto, AiAccountEmailVerifyBodyDto } from '@common/interfaces/gateway/ai/ai.dto';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { AiProxyService } from '../services/ai-proxy.service';

/**
 * Phần của chatbot gắn với tài khoản khách: danh tính, trí nhớ, lịch tư vấn, email nhận thông báo.
 * Các đường này cần khách đã đăng nhập; với khách vãng lai chính chatbot trả 401 LOGIN_REQUIRED theo khuôn của nó,
 * nên BFF để route ở chế độ đăng nhập tuỳ chọn thay vì tự chặn bằng một dạng lỗi khác.
 */
@ApiTags('AI - Tài khoản')
@Controller('ai')
@Authorization({ secured: false, optional: true })
export class AiAccountController {
  constructor(private readonly proxy: AiProxyService) {}

  @Get('auth/me')
  @ApiOperation({ summary: 'Chatbot đang thấy người gọi là ai: { customer_id, full_name, is_guest }' })
  me(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['auth', 'me'] });
  }

  @Get('memory')
  @ApiOperation({ summary: 'Những điều trợ lý đang ghi nhớ về khách' })
  listMemory(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['memory'] });
  }

  @Delete('memory/:factId')
  @ApiOperation({ summary: 'Xoá một điều đã ghi nhớ (204)' })
  deleteMemory(
    @Param('factId') factId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['memory', factId] });
  }

  @Delete('memory')
  @ApiOperation({ summary: 'Quên mọi điều đã ghi nhớ về khách: { deleted: n }' })
  clearMemory(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['memory'] });
  }

  @Get('appointments')
  @ApiOperation({ summary: 'Các lịch tư vấn sắp tới của khách' })
  listAppointments(
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['appointments'] });
  }

  @Get('appointments/:appointmentId')
  @ApiOperation({ summary: 'Chi tiết một lịch tư vấn (mã dạng LB-20261015-001)' })
  getAppointment(
    @Param('appointmentId') appointmentId: string,
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['appointments', appointmentId] });
  }

  @Get('account/email')
  @ApiOperation({ summary: 'Email nhận thông báo lịch hẹn: địa chỉ đã xác thực và địa chỉ đang chờ mã' })
  getEmail(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['account', 'email'] });
  }

  @Post('account/email')
  @AiThrottle()
  @ApiOperation({ summary: 'Gửi mã xác thực 6 chữ số tới một địa chỉ email' })
  @ApiBody({ type: AiAccountEmailBodyDto })
  setEmail(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['account', 'email'] });
  }

  @Post('account/email/verify')
  @AiThrottle()
  @ApiOperation({ summary: 'Xác nhận địa chỉ đang chờ bằng mã đã nhận' })
  @ApiBody({ type: AiAccountEmailVerifyBodyDto })
  verifyEmail(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['account', 'email', 'verify'] });
  }

  // Khai báo trước 'account/email' (DELETE) cho dễ đọc; hai đường khác độ dài nên không tranh nhau.
  @Delete('account/email/pending')
  @ApiOperation({ summary: 'Huỷ mã xác thực đang chờ' })
  cancelPendingEmail(
    @Req() request: AiRequest,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
  ) {
    return this.proxy.forward(request, response, user, { segments: ['account', 'email', 'pending'] });
  }

  @Delete('account/email')
  @ApiOperation({ summary: 'Gỡ địa chỉ email đã xác thực' })
  removeEmail(@Req() request: AiRequest, @Res() response: Response, @OptionalUserData() user: AuthorizedUser | null) {
    return this.proxy.forward(request, response, user, { segments: ['account', 'email'] });
  }
}
