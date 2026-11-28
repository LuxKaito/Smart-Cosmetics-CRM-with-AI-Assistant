import { Controller, Delete, Get, Param, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { AiProxyService } from '../services/ai-proxy.service';

/**
 * Phần của chatbot gắn với tài khoản khách: danh tính, trí nhớ, lịch tư vấn.
 * Thư lịch hẹn gửi tới email tài khoản cửa hàng (dịch vụ mail), nên không còn đường xác thực email riêng của chatbot.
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
}
