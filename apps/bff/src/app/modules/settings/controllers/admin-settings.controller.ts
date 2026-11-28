import { Body, Controller, Get, Inject, Put } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ShopSettingsDto, ShopSettingsUpdateDto } from '@common/interfaces/gateway/settings/settings.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  SettingsGetTcpRequest,
  SettingsUpdateTcpRequest,
  ShopSettingsTcpResponse,
} from '@common/interfaces/tcp/settings';

/**
 * Trang Cài đặt của admin: thông tin cửa hàng, phí giao hàng, thời gian giữ đơn, giờ nhận lịch tư vấn.
 * Khoá bí mật (SMTP, SePay, R2...) không nằm ở đây. Catalog kiểm tra lại toàn bộ khi ghi (kể cả giờ mở < giờ đóng).
 */
@ApiTags('Admin - Settings')
@Controller('admin/settings')
@Authorization({ secured: true })
export class AdminSettingsController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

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
  updateSettings(
    @Body() body: ShopSettingsUpdateDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return this.catalogClient
      .send<ShopSettingsTcpResponse, SettingsUpdateTcpRequest>(TCP_REQUEST_MESSAGE.SETTINGS.UPDATE, {
        data: { payload: body, updatedBy: user.email },
        processId,
      })
      .pipe(map((response) => new ResponseDto<ShopSettingsDto>({ data: response.data })));
  }
}
