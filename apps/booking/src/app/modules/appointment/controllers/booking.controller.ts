import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  BookingAppointmentTcpResponse,
  BookingCancelTcpRequest,
  BookingCreateTcpRequest,
  BookingCreateTcpResponse,
  BookingGetTcpRequest,
  BookingMyListTcpRequest,
  BookingMyListTcpResponse,
  BookingRescheduleTcpRequest,
  BookingServicesTcpResponse,
  BookingSlotsTcpRequest,
  BookingSlotsTcpResponse,
} from '@common/interfaces/tcp/booking';
import { BookingService } from '../services/booking.service';

/**
 * Thông điệp TCP của khách (BFF gọi sau khi đã xác minh token khách; chatbot đi qua BFF `/internal/booking/*`).
 * Thông tin khách (mã, tên, email, điện thoại) luôn do BFF điền từ token, không lấy từ thân yêu cầu của frontend.
 */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.SERVICES, Transport.TCP)
  async services(): Promise<Response<BookingServicesTcpResponse>> {
    return Response.success(await this.bookingService.services());
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.SLOTS, Transport.TCP)
  async slots(@RequestParams() request: BookingSlotsTcpRequest): Promise<Response<BookingSlotsTcpResponse>> {
    return Response.success(await this.bookingService.slots(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.CREATE, Transport.TCP)
  async create(@RequestParams() request: BookingCreateTcpRequest): Promise<Response<BookingCreateTcpResponse>> {
    return Response.success(await this.bookingService.create(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.MY_LIST, Transport.TCP)
  async myList(@RequestParams() request: BookingMyListTcpRequest): Promise<Response<BookingMyListTcpResponse>> {
    return Response.success(await this.bookingService.myList(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.GET, Transport.TCP)
  async get(@RequestParams() request: BookingGetTcpRequest): Promise<Response<BookingAppointmentTcpResponse>> {
    return Response.success(await this.bookingService.get(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.RESCHEDULE, Transport.TCP)
  async reschedule(
    @RequestParams() request: BookingRescheduleTcpRequest,
  ): Promise<Response<BookingAppointmentTcpResponse>> {
    return Response.success(await this.bookingService.reschedule(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.CANCEL, Transport.TCP)
  async cancel(@RequestParams() request: BookingCancelTcpRequest): Promise<Response<BookingAppointmentTcpResponse>> {
    return Response.success(await this.bookingService.cancel(request));
  }
}
