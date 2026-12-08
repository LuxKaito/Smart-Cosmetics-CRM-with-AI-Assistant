import { Injectable } from '@nestjs/common';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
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
import {
  BookingAppointmentTcpResponse,
  BookingCancelTcpRequest,
  BookingCreateTcpRequest,
  BookingCreateTcpResponse,
  BookingCustomerTcpRequest,
  BookingGetTcpRequest,
  BookingMyListTcpRequest,
  BookingMyListTcpResponse,
  BookingRescheduleTcpRequest,
  BookingServicesTcpRequest,
  BookingServicesTcpResponse,
  BookingSlotsTcpRequest,
  BookingSlotsTcpResponse,
} from '@common/interfaces/tcp/booking';
import { BookingClient } from '../client/booking.client';
import { appointmentCodeOf } from '../utils/booking-customer.util';

/**
 * Các use case lịch hẹn của KHÁCH, dùng chung cho web (`/appointments/*`) và chatbot (`/internal/booking/*`).
 * Phần khách (`customer`) do controller dựng từ danh tính đã xác minh. Thân yêu cầu chỉ được lấy đúng các trường của
 * hợp đồng: ValidationPipe của BFF không bật whitelist, nên trải nguyên thân sẽ cho phép gửi kèm `customerCode` lạ.
 */
@Injectable()
export class CustomerBookingService {
  constructor(private readonly booking: BookingClient) {}

  services(processId?: string): Promise<BookingServiceDto[]> {
    return this.booking.send<BookingServicesTcpResponse, BookingServicesTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.SERVICES,
      {},
      processId,
    );
  }

  slots(query: SlotsQueryDto, processId?: string): Promise<SlotsResponseDto> {
    return this.booking.send<BookingSlotsTcpResponse, BookingSlotsTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.SLOTS,
      { service: query.service, date: query.date },
      processId,
    );
  }

  create(
    customer: BookingCustomerTcpRequest,
    body: CreateAppointmentDto,
    processId?: string,
  ): Promise<CreatedAppointmentDto> {
    return this.booking.send<BookingCreateTcpResponse, BookingCreateTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.CREATE,
      { ...customer, serviceCode: body.serviceCode, startsAt: body.startsAt, note: body.note },
      processId,
    );
  }

  myList(customer: BookingCustomerTcpRequest, processId?: string): Promise<MyAppointmentsResponseDto> {
    return this.booking.send<BookingMyListTcpResponse, BookingMyListTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.MY_LIST,
      customer,
      processId,
    );
  }

  async get(customer: BookingCustomerTcpRequest, code: string, processId?: string): Promise<AppointmentDto> {
    return this.booking.send<BookingAppointmentTcpResponse, BookingGetTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.GET,
      { ...customer, code: appointmentCodeOf(code) },
      processId,
    );
  }

  async reschedule(
    customer: BookingCustomerTcpRequest,
    code: string,
    body: RescheduleAppointmentDto,
    processId?: string,
  ): Promise<AppointmentDto> {
    return this.booking.send<BookingAppointmentTcpResponse, BookingRescheduleTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.RESCHEDULE,
      { ...customer, code: appointmentCodeOf(code), startsAt: body.startsAt },
      processId,
    );
  }

  async cancel(
    customer: BookingCustomerTcpRequest,
    code: string,
    body: CancelAppointmentDto,
    processId?: string,
  ): Promise<AppointmentDto> {
    return this.booking.send<BookingAppointmentTcpResponse, BookingCancelTcpRequest>(
      TCP_REQUEST_MESSAGE.BOOKING.CANCEL,
      { ...customer, code: appointmentCodeOf(code), reason: body.reason },
      processId,
    );
  }
}
