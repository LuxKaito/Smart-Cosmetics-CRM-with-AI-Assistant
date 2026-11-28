import { Body, Controller, Get, Logger, Param, Patch, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AppointmentDto,
  StaffAppointmentsResponseDto,
  StaffAppointmentUpdateDto,
} from '@common/interfaces/gateway/booking/booking.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  BookingAppointmentTcpResponse,
  BookingStaffListTcpRequest,
  BookingStaffListTcpResponse,
  BookingStaffUpdateTcpRequest,
} from '@common/interfaces/tcp/booking';
import { BookingClient } from '../client/booking.client';
import { appointmentCodeOf, staffActorOf } from '../utils/booking-customer.util';
import { resolveAppointmentDate } from '../utils/vn-date.util';

/**
 * Lịch hẹn tư vấn tại cửa hàng cho nhân viên (dịch vụ booking, quyền `appointment.manage` của STAFF và ADMIN):
 * xem theo ngày, chốt hoàn thành / không đến (từ giờ hẹn trở đi), đổi giờ hoặc huỷ (bắt buộc lý do).
 * Giữ đúng URL của bản cũ (trước đây chuyển tiếp sang chatbot) để trang /staff/appointments không phải đổi đường dẫn.
 */
@ApiTags('Staff Appointment')
@Controller('staff/appointments')
@Authorization({ secured: true })
@Permissions([PERMISSION.APPOINTMENT_MANAGE])
export class StaffBookingController {
  private readonly logger = new Logger(StaffBookingController.name);

  constructor(private readonly booking: BookingClient) {}

  @Get()
  @ApiOperation({ summary: 'Mọi lịch hẹn (mọi trạng thái) trong một ngày theo giờ Việt Nam, xếp theo giờ bắt đầu' })
  @ApiQuery({ name: 'date', required: false, example: '2026-12-01', description: 'Bỏ trống: hôm nay (giờ Việt Nam)' })
  @ApiOkResponse({ type: StaffAppointmentsResponseDto })
  @ApiServiceUnavailableResponse({ description: 'Dịch vụ booking tạm thời không sẵn sàng' })
  async list(
    @Query('date') date: string | undefined,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await this.booking.send<BookingStaffListTcpResponse, BookingStaffListTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.STAFF_LIST,
      { date: resolveAppointmentDate(date), actor: staffActorOf(user) },
      processId,
    );
    return new ResponseDto<StaffAppointmentsResponseDto>({ data });
  }

  @Patch(':code')
  @ApiOperation({
    summary: 'Chốt complete / no_show (từ giờ hẹn trở đi), đổi giờ (reschedule) hoặc huỷ (cancel) một lịch confirmed',
    description: 'cancel, reschedule bắt buộc `reason`; reschedule bắt buộc thêm `startsAt` (kiểm như đặt mới).',
  })
  @ApiParam({
    name: 'code',
    example: 'LH-20261201-001',
    description: 'Mã lịch hẹn LH-YYYYMMDD-NNN hoặc LB-YYYYMMDD-NNN',
  })
  @ApiOkResponse({ type: AppointmentDto })
  @ApiNotFoundResponse({ description: 'APPOINTMENT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'INVALID_APPOINTMENT_STATUS (NOT_ACTIVE: đã huỷ / đã chốt; TOO_EARLY: chưa tới giờ hẹn), SLOT_UNAVAILABLE',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Đổi giờ: BOOKING_TOO_LATE, SLOT_UNAVAILABLE (TOO_FAR, OUTSIDE_HOURS)',
  })
  async update(
    @Param('code') code: string,
    @Body() body: StaffAppointmentUpdateDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const appointmentCode = appointmentCodeOf(code);
    const data = await this.booking.send<BookingAppointmentTcpResponse, BookingStaffUpdateTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.STAFF_UPDATE,
      {
        code: appointmentCode,
        action: body.action,
        reason: body.reason,
        startsAt: body.startsAt,
        source: 'staff',
        actor: staffActorOf(user),
      },
      processId,
    );
    this.logger.log(`Nhân viên ${user.id} ${body.action} lịch hẹn ${appointmentCode}: ${data?.status}`);
    return new ResponseDto<AppointmentDto>({ data });
  }
}
