import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController } from '@nestjs/swagger';
import { ProcessId } from '@common/decorators/process-id.decorator';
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
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { ChatbotCustomer, ChatbotCustomerGuard } from '../guards/chatbot-customer.guard';
import { CustomerBookingService } from '../services/customer-booking.service';
import { chatbotCustomerOf } from '../utils/booking-customer.util';

/**
 * Lịch hẹn cho chatbot (tool đặt lịch, MCP booking) gọi THAY khách: đúng các use case của `/appointments/*`, ghi
 * `source = chatbot`. Không khai `@Authorization` để UserGuard không đem token chatbot đi hỏi authorizer như token
 * phiên của cửa hàng; ChatbotCustomerGuard tự xác minh token khách mà chatbot chuyển tiếp (xem guard).
 * Ẩn khỏi Swagger công khai. Khách vãng lai không có token khách nên luôn nhận 401: chatbot dùng
 * `GET /appointments/services|slots` công khai cho phần xem.
 */
@ApiExcludeController()
@ApiBearerAuth()
@Controller('internal/booking')
@UseGuards(ChatbotCustomerGuard)
export class InternalBookingController {
  constructor(private readonly bookings: CustomerBookingService) {}

  @Get('services')
  async services(@ProcessId() processId: string) {
    return new ResponseDto<BookingServiceDto[]>({ data: await this.bookings.services(processId) });
  }

  @Get('slots')
  async slots(@Query() query: SlotsQueryDto, @ProcessId() processId: string) {
    return new ResponseDto<SlotsResponseDto>({ data: await this.bookings.slots(query, processId) });
  }

  @Post('create')
  async create(
    @Body() body: CreateAppointmentDto,
    @ChatbotCustomer() customer: CustomerSummaryTcpResponse,
    @ProcessId() processId: string,
  ) {
    const data = await this.bookings.create(chatbotCustomerOf(customer), body, processId);
    return new ResponseDto<CreatedAppointmentDto>({ data, statusCode: HttpStatus.CREATED });
  }

  @Get('my')
  async my(@ChatbotCustomer() customer: CustomerSummaryTcpResponse, @ProcessId() processId: string) {
    return new ResponseDto<MyAppointmentsResponseDto>({
      data: await this.bookings.myList(chatbotCustomerOf(customer), processId),
    });
  }

  @Get('get/:code')
  async getOne(
    @Param('code') code: string,
    @ChatbotCustomer() customer: CustomerSummaryTcpResponse,
    @ProcessId() processId: string,
  ) {
    return new ResponseDto<AppointmentDto>({
      data: await this.bookings.get(chatbotCustomerOf(customer), code, processId),
    });
  }

  @Patch('reschedule/:code')
  async reschedule(
    @Param('code') code: string,
    @Body() body: RescheduleAppointmentDto,
    @ChatbotCustomer() customer: CustomerSummaryTcpResponse,
    @ProcessId() processId: string,
  ) {
    return new ResponseDto<AppointmentDto>({
      data: await this.bookings.reschedule(chatbotCustomerOf(customer), code, body, processId),
    });
  }

  @Patch('cancel/:code')
  async cancel(
    @Param('code') code: string,
    @Body() body: CancelAppointmentDto,
    @ChatbotCustomer() customer: CustomerSummaryTcpResponse,
    @ProcessId() processId: string,
  ) {
    return new ResponseDto<AppointmentDto>({
      data: await this.bookings.cancel(chatbotCustomerOf(customer), code, body, processId),
    });
  }
}
