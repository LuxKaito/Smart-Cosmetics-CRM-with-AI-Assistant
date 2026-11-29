import { Body, Controller, Get, HttpStatus, Logger, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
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
  STAFF_APPOINTMENT_RANGE_MAX_DAYS,
  StaffAppointmentDto,
  StaffAppointmentQueryDto,
  StaffAppointmentsResponseDto,
  StaffAppointmentUpdateDto,
  StaffCreateAppointmentDto,
} from '@common/interfaces/gateway/booking/booking.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  BookingStaffAppointmentTcpResponse,
  BookingStaffCreateTcpRequest,
  BookingStaffListTcpRequest,
  BookingStaffListTcpResponse,
  BookingStaffUpdateTcpRequest,
} from '@common/interfaces/tcp/booking';
import { BookingClient } from '../client/booking.client';
import { CustomerDirectoryService } from '../services/customer-directory.service';
import { appointmentCodeOf, staffActorOf, staffBookedCustomerOf } from '../utils/booking-customer.util';
import { resolveAppointmentRange } from '../utils/vn-date.util';

/**
 * Lịch hẹn tư vấn tại cửa hàng cho nhân viên (dịch vụ booking, quyền `appointment.manage` của STAFF và ADMIN):
 * xem theo khoảng ngày (lưới lịch), đặt hộ khách đã có tài khoản, chốt hoàn thành / không đến (từ giờ hẹn trở đi), đổi
 * giờ hoặc huỷ (bắt buộc lý do). Mọi lịch trả về có thêm `seat`, `customerCode` (StaffAppointmentDto).
 * Giữ đúng URL của bản cũ (trước đây chuyển tiếp sang chatbot) để trang /staff/appointments không phải đổi đường dẫn.
 */
@ApiTags('Staff Appointment')
@Controller('staff/appointments')
@Authorization({ secured: true })
@Permissions([PERMISSION.APPOINTMENT_MANAGE])
export class StaffBookingController {
  private readonly logger = new Logger(StaffBookingController.name);

  constructor(
    private readonly booking: BookingClient,
    private readonly customers: CustomerDirectoryService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Mọi lịch hẹn (mọi trạng thái) trong một khoảng ngày theo giờ Việt Nam, kèm lưới giờ từ Cài đặt',
    description:
      '`from`, `to` tính cả hai đầu, tối đa 7 ngày; chỉ gửi một trong hai: đúng ngày đó. Không gửi `from` / `to`: ' +
      '`date` (cách gọi cũ), bỏ trống nốt: hôm nay. Xếp theo giờ bắt đầu, ghế, mã.',
  })
  @ApiOkResponse({ type: StaffAppointmentsResponseDto })
  @ApiBadRequestResponse({ description: 'VALIDATION_ERROR: ngày sai, to trước from, hoặc dài hơn 7 ngày' })
  @ApiServiceUnavailableResponse({ description: 'Dịch vụ booking hoặc cài đặt cửa hàng tạm thời không sẵn sàng' })
  async list(
    @Query() query: StaffAppointmentQueryDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const { from, to } = resolveAppointmentRange(
      { from: query?.from, to: query?.to, date: query?.date },
      STAFF_APPOINTMENT_RANGE_MAX_DAYS,
    );
    const data = await this.booking.send<BookingStaffListTcpResponse, BookingStaffListTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.STAFF_LIST,
      { from, to, actor: staffActorOf(user) },
      processId,
    );
    return new ResponseDto<StaffAppointmentsResponseDto>({ data });
  }

  @Post()
  @ApiOperation({
    summary: 'Nhân viên đặt hộ khách đã có tài khoản (khách gọi điện / ghé cửa hàng), source = staff',
    description:
      'Tên, email, điện thoại của khách tra từ tài khoản theo `customerCode`; tra không được thì KHÔNG đặt. Luật như khách ' +
      'đặt, trừ đặt trước `leadMinutes` và `maxDaysAhead`. Có `seat`: chỉ thử đúng ghế đó. Khách nhận thư xác nhận.',
  })
  @ApiCreatedResponse({ type: StaffAppointmentDto })
  @ApiNotFoundResponse({ description: 'CUSTOMER_NOT_FOUND, SERVICE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'SLOT_UNAVAILABLE (SEAT_TAKEN: ghế đã chọn bận; SLOT_TAKEN; OVERLAP_SELF)' })
  @ApiUnprocessableEntityResponse({
    description:
      'CUSTOMER_BLOCKED; BOOKING_TOO_LATE (PAST); SLOT_UNAVAILABLE (OUTSIDE_HOURS); BOOKING_LIMIT_REACHED (TOO_MANY)',
  })
  @ApiServiceUnavailableResponse({ description: 'user-access, booking hoặc cài đặt cửa hàng tạm thời không sẵn sàng' })
  async create(
    @Body() body: StaffCreateAppointmentDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    // Tra lỗi (503) thì ném tiếp: không có thông tin khách thì không đặt.
    const customer = staffBookedCustomerOf(await this.customers.findByCode(body.customerCode, processId));
    const data = await this.booking.send<BookingStaffAppointmentTcpResponse, BookingStaffCreateTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.STAFF_CREATE,
      {
        ...customer,
        serviceCode: body.serviceCode,
        startsAt: body.startsAt,
        seat: body.seat,
        note: body.note,
        source: 'staff',
        actor: staffActorOf(user),
      },
      processId,
    );
    this.logger.log(`Nhân viên ${user.id} đặt hộ ${customer.customerCode}: lịch ${data?.code} ghế ${data?.seat}`);
    return new ResponseDto<StaffAppointmentDto>({ data, statusCode: HttpStatus.CREATED });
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
  @ApiOkResponse({ type: StaffAppointmentDto })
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
    const data = await this.booking.send<BookingStaffAppointmentTcpResponse, BookingStaffUpdateTcpRequest>(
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
    return new ResponseDto<StaffAppointmentDto>({ data });
  }
}
