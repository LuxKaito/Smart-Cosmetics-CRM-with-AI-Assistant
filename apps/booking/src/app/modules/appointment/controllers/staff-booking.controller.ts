import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  BookingRoomsInUseTcpRequest,
  BookingRoomsInUseTcpResponse,
  BookingStaffAppointmentTcpResponse,
  BookingStaffCreateTcpRequest,
  BookingStaffListTcpRequest,
  BookingStaffListTcpResponse,
  BookingStaffUpdateTcpRequest,
} from '@common/interfaces/tcp/booking';
import { StaffBookingService } from '../services/staff-booking.service';

/** Thông điệp TCP của nhân viên; BFF đã kiểm quyền `appointment.manage` trước khi gọi. */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class StaffBookingController {
  constructor(private readonly staffBookingService: StaffBookingService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.STAFF_LIST, Transport.TCP)
  async list(@RequestParams() request: BookingStaffListTcpRequest): Promise<Response<BookingStaffListTcpResponse>> {
    return Response.success(await this.staffBookingService.list(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.STAFF_CREATE, Transport.TCP)
  async create(
    @RequestParams() request: BookingStaffCreateTcpRequest,
  ): Promise<Response<BookingStaffAppointmentTcpResponse>> {
    return Response.success(await this.staffBookingService.create(request));
  }

  /** BFF hỏi trước khi admin lưu Cài đặt có ít phòng tư vấn hơn. */
  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.ROOMS_IN_USE, Transport.TCP)
  async roomsInUse(
    @RequestParams() request: BookingRoomsInUseTcpRequest,
  ): Promise<Response<BookingRoomsInUseTcpResponse>> {
    return Response.success(await this.staffBookingService.roomsInUse(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.BOOKING.STAFF_UPDATE, Transport.TCP)
  async update(
    @RequestParams() request: BookingStaffUpdateTcpRequest,
  ): Promise<Response<BookingStaffAppointmentTcpResponse>> {
    return Response.success(await this.staffBookingService.update(request));
  }
}
