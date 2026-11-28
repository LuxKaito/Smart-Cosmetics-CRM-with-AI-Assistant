import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  StaffAppointmentDetailResponseDto,
  StaffAppointmentListQueryDto,
  StaffAppointmentListResponseDto,
  UpdateStaffAppointmentStatusDto,
} from '@common/interfaces/gateway/staff-appointment/staff-appointment.dto';
import { StaffAppointmentService } from '../services/staff-appointment.service';

/** Lịch hẹn tư vấn tại cửa hàng cho nhân viên: xem theo ngày, đánh dấu đã đến / không đến. Dữ liệu nằm ở chatbot. */
@ApiTags('Staff Appointment')
@Controller('staff/appointments')
@Authorization({ secured: true })
export class StaffAppointmentController {
  constructor(private readonly appointments: StaffAppointmentService) {}

  @Get()
  @Permissions([PERMISSION.APPOINTMENT_GET_ALL])
  @ApiOperation({ summary: 'Mọi lịch hẹn (mọi trạng thái) trong một ngày theo giờ Việt Nam, xếp theo giờ bắt đầu' })
  @ApiOkResponse({ type: StaffAppointmentListResponseDto })
  @ApiServiceUnavailableResponse({ description: 'Không kết nối được chatbot' })
  async list(
    @Query() query: StaffAppointmentListQueryDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await this.appointments.list(query.date, user, processId);
    return new ResponseDto<StaffAppointmentListResponseDto>({ data });
  }

  @Patch(':id')
  @Permissions([PERMISSION.APPOINTMENT_UPDATE_STATUS])
  @ApiOperation({
    summary: 'Chốt kết quả buổi hẹn đang ở trạng thái confirmed: completed (đã đến) hoặc no_show (không đến)',
  })
  @ApiParam({ name: 'id', example: 'LH-20261129-001', description: 'Mã lịch hẹn LH-YYYYMMDD-NNN hoặc LB-YYYYMMDD-NNN' })
  @ApiOkResponse({ type: StaffAppointmentDetailResponseDto })
  @ApiNotFoundResponse({ description: 'Không có lịch hẹn mã này' })
  @ApiConflictResponse({
    description: 'Lịch đã huỷ / đã chốt kết quả khác, hoặc chưa tới giờ hẹn (thông báo tiếng Việt của chatbot)',
  })
  @ApiUnprocessableEntityResponse({ description: 'Chatbot từ chối dữ liệu gửi lên' })
  @ApiServiceUnavailableResponse({ description: 'Không kết nối được chatbot' })
  async updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateStaffAppointmentStatusDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await this.appointments.updateStatus(id, body.status, user, processId);
    return new ResponseDto<StaffAppointmentDetailResponseDto>({ data });
  }
}
