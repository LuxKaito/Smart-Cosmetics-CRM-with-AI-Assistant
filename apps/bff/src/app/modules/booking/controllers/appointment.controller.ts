import { Body, Controller, Get, HttpStatus, Logger, Param, Patch, Post, Query } from '@nestjs/common';
import {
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
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AppointmentDto,
  BookingServiceDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  CreatedAppointmentDto,
  MyAppointmentsResponseDto,
  RescheduleAppointmentDto,
  SlotsQueryDto,
  SlotsResponseDto,
} from '@common/interfaces/gateway/booking/booking.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { CustomerBookingService } from '../services/customer-booking.service';
import { requireCustomerCode } from '../../order/client/business-error';
import { CustomerDirectoryService } from '../services/customer-directory.service';
import { webCustomerOf } from '../utils/booking-customer.util';

const CODE_PARAM = { name: 'code', example: 'LH-20261201-001', description: 'Mã lịch hẹn LH-YYYYMMDD-NNN' };
const CHANGE_ERRORS =
  '409 INVALID_APPOINTMENT_STATUS (NOT_ACTIVE: lịch không còn confirmed) hoặc SLOT_UNAVAILABLE (SLOT_TAKEN, OVERLAP_SELF); ' +
  '422 BOOKING_TOO_LATE, SLOT_UNAVAILABLE (TOO_FAR, OUTSIDE_HOURS); lý do cụ thể ở data.details.reason';

/**
 * Lịch hẹn tư vấn của khách (dịch vụ booking). Dịch vụ và khung giờ xem công khai; đặt, xem, đổi, huỷ cần đăng nhập
 * bằng tài khoản khách hàng (có mã KH). Tên, email, điện thoại của khách lấy từ tài khoản, không nhận từ thân yêu cầu.
 * Lỗi nghiệp vụ: `data.code` là mã lỗi, `data.details.reason` là lý do cụ thể (PAST, TOO_SOON, SLOT_TAKEN...).
 */
@ApiTags('Appointment')
@Controller('appointments')
@Authorization({ secured: true })
export class AppointmentController {
  private readonly logger = new Logger(AppointmentController.name);

  constructor(
    private readonly bookings: CustomerBookingService,
    private readonly customers: CustomerDirectoryService,
  ) {}

  // Khai báo trước ':code' để 'services', 'slots', 'my' không bị hiểu là mã lịch.
  @Get('services')
  @Authorization({ secured: false })
  @ApiOperation({ summary: 'Dịch vụ tư vấn đang nhận đặt lịch (công khai)' })
  @ApiOkResponse({ type: [BookingServiceDto] })
  async services(@ProcessId() processId: string) {
    return new ResponseDto<BookingServiceDto[]>({ data: await this.bookings.services(processId) });
  }

  @Get('slots')
  @Authorization({ secured: false })
  @ApiOperation({
    summary: 'Khung giờ của một dịch vụ trong một ngày (công khai)',
    description:
      'Mọi khung từ giờ mở tới giờ đóng − thời lượng, kèm còn chỗ hay không; ngày ngoài phạm vi trả mảng rỗng.',
  })
  @ApiOkResponse({ type: SlotsResponseDto })
  @ApiNotFoundResponse({ description: 'SERVICE_NOT_FOUND: mã dịch vụ không có hoặc đã tạm ngừng' })
  async slots(@Query() query: SlotsQueryDto, @ProcessId() processId: string) {
    return new ResponseDto<SlotsResponseDto>({ data: await this.bookings.slots(query, processId) });
  }

  @Post()
  @ApiOperation({ summary: 'Đặt lịch tư vấn; giờ bắt đầu phải trùng một khung còn chỗ của /appointments/slots' })
  @ApiCreatedResponse({
    type: CreatedAppointmentDto,
    description: 'alreadyBooked=true: khách đã có đúng lịch này, trả lại lịch cũ, không tạo lịch mới',
  })
  @ApiNotFoundResponse({ description: 'SERVICE_NOT_FOUND' })
  @ApiConflictResponse({ description: 'SLOT_UNAVAILABLE (SLOT_TAKEN, OVERLAP_SELF): khung vừa hết chỗ / trùng giờ' })
  @ApiUnprocessableEntityResponse({
    description: 'BOOKING_TOO_LATE (PAST, TOO_SOON), SLOT_UNAVAILABLE (TOO_FAR, OUTSIDE_HOURS), BOOKING_LIMIT_REACHED',
  })
  @ApiServiceUnavailableResponse({ description: 'Dịch vụ booking hoặc cài đặt cửa hàng tạm thời không sẵn sàng' })
  async create(@Body() body: CreateAppointmentDto, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    // Kiểm mã khách trước khi tra điện thoại: tài khoản nhân viên nhận 403 ngay, không gọi user-access.
    const customerCode = requireCustomerCode(user);
    const customer = webCustomerOf(user, await this.phoneOf(customerCode, processId));
    const data = await this.bookings.create(customer, body, processId);
    return new ResponseDto<CreatedAppointmentDto>({ data, statusCode: HttpStatus.CREATED });
  }

  @Get('my')
  @ApiOperation({ summary: 'Lịch hẹn của tôi (mọi trạng thái), giờ hẹn mới nhất trước' })
  @ApiOkResponse({ type: MyAppointmentsResponseDto })
  async my(@UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return new ResponseDto<MyAppointmentsResponseDto>({
      data: await this.bookings.myList(webCustomerOf(user), processId),
    });
  }

  @Get(':code')
  @ApiOperation({ summary: 'Một lịch hẹn của tôi' })
  @ApiParam(CODE_PARAM)
  @ApiOkResponse({ type: AppointmentDto })
  @ApiNotFoundResponse({ description: 'APPOINTMENT_NOT_FOUND (kể cả lịch của khách khác)' })
  async getOne(@Param('code') code: string, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return new ResponseDto<AppointmentDto>({ data: await this.bookings.get(webCustomerOf(user), code, processId) });
  }

  @Patch(':code/reschedule')
  @ApiOperation({ summary: 'Đổi giờ lịch confirmed của tôi; giữ nguyên mã lịch, kiểm như đặt mới' })
  @ApiParam(CODE_PARAM)
  @ApiOkResponse({ type: AppointmentDto })
  @ApiConflictResponse({ description: CHANGE_ERRORS })
  async reschedule(
    @Param('code') code: string,
    @Body() body: RescheduleAppointmentDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return new ResponseDto<AppointmentDto>({
      data: await this.bookings.reschedule(webCustomerOf(user), code, body, processId),
    });
  }

  @Patch(':code/cancel')
  @ApiOperation({ summary: 'Huỷ lịch confirmed của tôi; bắt buộc lý do' })
  @ApiParam(CODE_PARAM)
  @ApiOkResponse({ type: AppointmentDto })
  @ApiConflictResponse({ description: CHANGE_ERRORS })
  async cancel(
    @Param('code') code: string,
    @Body() body: CancelAppointmentDto,
    @UserData() user: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    return new ResponseDto<AppointmentDto>({
      data: await this.bookings.cancel(webCustomerOf(user), code, body, processId),
    });
  }

  /**
   * Số điện thoại của khách (AuthorizedUser không có). user-access không trả lời thì vẫn đặt lịch, chỉ là lịch không
   * có số điện thoại: thiếu số không đáng để khách mất khung giờ vừa chọn.
   */
  private async phoneOf(customerCode: string, processId: string): Promise<string | null> {
    try {
      return (await this.customers.findByCode(customerCode, processId))?.phone ?? null;
    } catch (error) {
      this.logger.warn(`Không tra được điện thoại của ${customerCode}: ${(error as Error)?.message ?? String(error)}`);
      return null;
    }
  }
}
