import { Controller, Delete, Get, HttpStatus, Param, Query, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { OptionalUserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { CustomerBookingService } from '../../booking/services/customer-booking.service';
import { ShopInfoService } from '../../booking/services/shop-info.service';
import { webCustomerOf } from '../../booking/utils/booking-customer.util';
import { selectLegacyAppointments, toLegacyDetail, toLegacySummary } from '../../booking/utils/legacy-appointment.util';
import { BffBusinessError } from '../../order/client/business-error';
import { AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { AiProxyService } from '../services/ai-proxy.service';

/**
 * Phần của chatbot gắn với tài khoản khách: danh tính, trí nhớ, lịch tư vấn.
 * Thư lịch hẹn gửi tới email tài khoản cửa hàng (dịch vụ mail), nên không còn đường xác thực email riêng của chatbot.
 * Danh tính, trí nhớ: với khách vãng lai chính chatbot trả 401 LOGIN_REQUIRED theo khuôn của nó, nên BFF để route ở
 * chế độ đăng nhập tuỳ chọn thay vì tự chặn bằng một dạng lỗi khác.
 * Lịch tư vấn: nay đọc từ dịch vụ booking (cùng dữ liệu với `/appointments/my`), giữ URL và dạng dữ liệu cũ của chatbot
 * để trang "Lịch hẹn" hiện có không vỡ.
 */
@ApiTags('AI - Tài khoản')
@Controller('ai')
@Authorization({ secured: false, optional: true })
export class AiAccountController {
  constructor(
    private readonly proxy: AiProxyService,
    private readonly bookings: CustomerBookingService,
    private readonly shopInfo: ShopInfoService,
  ) {}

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
  @ApiOperation({
    summary: 'Lịch tư vấn của khách (dạng cũ của chatbot, đọc từ dịch vụ booking)',
    description:
      'Mặc định: lịch confirmed chưa kết thúc, sớm nhất trước. `?include_past=true`: kèm lịch sử, mới nhất trước. ' +
      'Trả mảng snake_case không bọc khuôn { success, data } như trước; trang mới dùng GET /appointments/my.',
  })
  @ApiQuery({ name: 'include_past', required: false, example: 'true' })
  async listAppointments(
    @Query('include_past') includePast: string | undefined,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ) {
    const customer = this.customerOf(user);
    const [list, shop] = await Promise.all([this.bookings.myList(customer, processId), this.shopInfo.get(processId)]);
    const past = includePast === 'true' || includePast === '1';
    response.json(selectLegacyAppointments(list?.items ?? [], past).map((item) => toLegacySummary(item, shop)));
    return {};
  }

  @Get('appointments/:appointmentId')
  @ApiOperation({ summary: 'Chi tiết một lịch tư vấn của khách (dạng cũ của chatbot, đọc từ dịch vụ booking)' })
  async getAppointment(
    @Param('appointmentId') appointmentId: string,
    @Res() response: Response,
    @OptionalUserData() user: AuthorizedUser | null,
    @ProcessId() processId: string,
  ) {
    const customer = this.customerOf(user);
    const [appointment, shop] = await Promise.all([
      this.bookings.get(customer, appointmentId, processId),
      this.shopInfo.get(processId),
    ]);
    response.json(toLegacyDetail(appointment, shop));
    return {};
  }

  /** Lịch hẹn gắn với mã khách: khách vãng lai, tài khoản nhân viên nhận 401 như chatbot từng trả (LOGIN_REQUIRED). */
  private customerOf(user: AuthorizedUser | null) {
    if (!user?.customerCode) throw new BffBusinessError('AUTH_REQUIRED', HttpStatus.UNAUTHORIZED);
    return webCustomerOf(user);
  }
}
