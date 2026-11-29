import { Body, Controller, Get, HttpStatus, Inject, Logger, Put } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { firstValueFrom, map, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ShopSettingsDto, ShopSettingsUpdateDto } from '@common/interfaces/gateway/settings/settings.dto';
import { BookingRoomsInUseTcpRequest, BookingRoomsInUseTcpResponse } from '@common/interfaces/tcp/booking';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  SettingsGetTcpRequest,
  SettingsUpdateTcpRequest,
  ShopSettingsTcpResponse,
} from '@common/interfaces/tcp/settings';
import { BusinessError } from '../../auth/utils/tcp.util';

/** Chờ booking trả lời câu hỏi "phòng còn lịch không" tối đa chừng này; quá thì vẫn lưu (xem checkRoomsInUse). */
const ROOMS_CHECK_TIMEOUT_MS = 5000;

/**
 * Trang Cài đặt của admin: thông tin cửa hàng, phí giao hàng, thời gian giữ đơn, giờ nhận lịch tư vấn.
 * Khoá bí mật (SMTP, SePay, R2...) không nằm ở đây. Catalog kiểm tra lại toàn bộ khi ghi (kể cả giờ mở < giờ đóng).
 */
@ApiTags('Admin - Settings')
@Controller('admin/settings')
@Authorization({ secured: true })
export class AdminSettingsController {
  private readonly logger = new Logger(AdminSettingsController.name);

  constructor(
    @Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient,
    @Inject(TCP_SERVICES.BOOKING_SERVICE) private readonly bookingClient: TcpClient,
  ) {}

  @Get()
  @Permissions([PERMISSION.SETTINGS_MANAGE])
  @ApiOperation({ summary: 'Toàn bộ cài đặt cửa hàng, kèm thời điểm và người sửa lần cuối' })
  @ApiOkResponse({ type: ShopSettingsDto })
  getSettings(@ProcessId() processId: string) {
    return this.catalogClient
      .send<ShopSettingsTcpResponse, SettingsGetTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.GET, {
        data: {},
        processId,
      })
      .pipe(map((response) => new ResponseDto<ShopSettingsDto>({ data: response.data })));
  }

  @Put()
  @Permissions([PERMISSION.SETTINGS_MANAGE])
  @ApiOperation({
    summary: 'Sửa cài đặt: chỉ gửi nhóm/trường cần đổi; websiteUrl không sửa được (lấy từ FRONTEND_URL)',
  })
  @ApiOkResponse({ type: ShopSettingsDto })
  async updateSettings(
    @Body() body: ShopSettingsUpdateDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    await this.checkRoomsInUse(body, processId);
    return this.catalogClient
      .send<ShopSettingsTcpResponse, SettingsUpdateTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.UPDATE, {
        data: { payload: body, updatedBy: user.email },
        processId,
      })
      .pipe(map((response) => new ResponseDto<ShopSettingsDto>({ data: response.data })));
  }

  /**
   * Bớt phòng tư vấn: phòng là ghế 1…n theo thứ tự danh sách, nên giữ lại `rooms.length` phòng là bỏ các ghế lớn hơn.
   * Còn lịch `confirmed` chưa kết thúc ở các ghế đó thì từ chối (409 BOOKING_ROOMS_IN_USE, kèm ghế / số lịch / giờ sớm
   * nhất), vì những lịch đó sẽ không còn cột phòng trên lịch của nhân viên. Kiểm ở BFF vì BFF đã nối sẵn cả catalog
   * (nơi lưu Cài đặt) lẫn booking; thêm đường catalog → booking sẽ tạo vòng phụ thuộc (booking đọc Cài đặt từ catalog).
   * Hỏi rồi mới lưu, không khoá: lịch đặt chen vào giữa vẫn được booking tính chỗ (effectiveBusy). Booking không trả
   * lời thì vẫn lưu và ghi log, cùng lý do đó.
   */
  private async checkRoomsInUse(body: ShopSettingsUpdateDto, processId: string): Promise<void> {
    const rooms = (body as { booking?: { rooms?: unknown } } | null)?.booking?.rooms;
    if (!Array.isArray(rooms) || rooms.length < 1) return;

    let usage: BookingRoomsInUseTcpResponse | undefined;
    try {
      const response = await firstValueFrom(
        this.bookingClient
          .send<BookingRoomsInUseTcpResponse, BookingRoomsInUseTcpRequest>(TCP_REQUEST_MESSAGE.BOOKING.ROOMS_IN_USE, {
            data: { rooms: rooms.length },
            processId,
          })
          .pipe(timeout(ROOMS_CHECK_TIMEOUT_MS)),
      );
      usage = response?.data;
    } catch (error) {
      const reason = (error as { code?: string })?.code ?? (error as Error)?.message;
      this.logger.warn(`Không hỏi được booking về lịch ở các phòng sắp bỏ (${processId}), vẫn lưu cài đặt: ${reason}`);
      return;
    }
    if (usage?.conflicts?.length) {
      throw new BusinessError('BOOKING_ROOMS_IN_USE', HttpStatus.CONFLICT, usage);
    }
  }
}
