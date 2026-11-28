import { HttpException } from '@nestjs/common';
import { BffBusinessError } from '../../order/client/business-error';
import {
  assertAppointmentId,
  chatbotErrorToException,
  isRealDate,
  resolveAppointmentDate,
  toStaffAppointment,
  vietnamToday,
} from './staff-appointment.util';

const CHATBOT_ITEM = {
  appointment_id: 'LB-20261129-001',
  status: 'confirmed',
  service_code: 'skin_check',
  service: 'Soi da',
  start: '2026-11-29T09:00:00+07:00',
  end: '2026-11-29T09:30:00+07:00',
  date_label: '29/11/2026',
  time_label: '09:00 – 09:30',
  minutes: 30,
  location: 'LuxBerry Quận 1',
  note: 'Da dầu',
  seat: 2,
  customer_id: 'KH0412',
  customer_name: 'Nguyễn Văn A',
  customer_phone: '0901234567',
};

describe('vietnamToday', () => {
  it('lấy ngày theo giờ Việt Nam, không theo UTC', () => {
    // 23:30 UTC ngày 28 là 06:30 sáng ngày 29 ở Việt Nam.
    expect(vietnamToday(new Date('2026-11-28T23:30:00Z'))).toBe('2026-11-29');
    expect(vietnamToday(new Date('2026-11-28T16:59:59Z'))).toBe('2026-11-28');
    expect(vietnamToday(new Date('2026-11-28T17:00:00Z'))).toBe('2026-11-29');
  });
});

describe('isRealDate / resolveAppointmentDate', () => {
  it('nhận ngày có thật', () => {
    expect(isRealDate('2026-11-29')).toBe(true);
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(resolveAppointmentDate('2026-11-29')).toBe('2026-11-29');
  });

  it('bỏ trống thì là hôm nay theo giờ Việt Nam', () => {
    const now = new Date('2026-11-28T20:00:00Z');
    expect(resolveAppointmentDate(undefined, now)).toBe('2026-11-29');
    expect(resolveAppointmentDate('', now)).toBe('2026-11-29');
  });

  it.each(['2026-02-30', '2026-13-01', '2027-02-29', '2026-11-29T00:00', '29/11/2026', '２０２６-11-29'])(
    'từ chối %s bằng lỗi 400',
    (value) => {
      expect(isRealDate(value)).toBe(false);
      expect(() => resolveAppointmentDate(value)).toThrow(BffBusinessError);
      try {
        resolveAppointmentDate(value);
      } catch (error) {
        expect(error).toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 400 });
      }
    },
  );
});

describe('assertAppointmentId', () => {
  it.each(['LB-20261129-001', 'LH-20261201-123'])('nhận %s', (id) => {
    expect(assertAppointmentId(id)).toBe(id);
  });

  it.each([
    '',
    'DH000001',
    'LB-2026112-001',
    'LB-20261129-0011',
    'lb-20261129-001',
    'LB-20261129-001/../x',
    'XX-20261129-001',
  ])('từ chối %p', (id) => {
    expect(() => assertAppointmentId(id)).toThrow(BffBusinessError);
  });
});

describe('toStaffAppointment', () => {
  it('đổi snake_case của chatbot sang camelCase', () => {
    expect(toStaffAppointment(CHATBOT_ITEM)).toEqual({
      id: 'LB-20261129-001',
      status: 'confirmed',
      serviceCode: 'skin_check',
      service: 'Soi da',
      start: '2026-11-29T09:00:00+07:00',
      end: '2026-11-29T09:30:00+07:00',
      dateLabel: '29/11/2026',
      timeLabel: '09:00 – 09:30',
      minutes: 30,
      location: 'LuxBerry Quận 1',
      note: 'Da dầu',
      seat: 2,
      customerCode: 'KH0412',
      customerName: 'Nguyễn Văn A',
      customerPhone: '0901234567',
    });
  });

  it('trạng thái lạ được giữ nguyên, không đoán thành confirmed', () => {
    expect(toStaffAppointment({ ...CHATBOT_ITEM, status: 'rescheduled' })?.status).toBe('rescheduled');
  });

  it('khách chưa có số điện thoại: customerPhone là null', () => {
    expect(toStaffAppointment({ ...CHATBOT_ITEM, customer_phone: null })?.customerPhone).toBeNull();
  });

  it('thiếu mã lịch hẹn hoặc không phải đối tượng: null', () => {
    expect(toStaffAppointment({ ...CHATBOT_ITEM, appointment_id: '' })).toBeNull();
    expect(toStaffAppointment(null)).toBeNull();
    expect(toStaffAppointment('x')).toBeNull();
  });
});

describe('chatbotErrorToException', () => {
  it.each([
    [
      409,
      { code: 'TOO_EARLY', message: 'Chưa tới giờ hẹn nên chưa chốt được kết quả.' },
      409,
      'Chưa tới giờ hẹn nên chưa chốt được kết quả.',
    ],
    [409, { code: 'INVALID_STATUS', message: 'Lịch hẹn đã huỷ.' }, 409, 'Lịch hẹn đã huỷ.'],
    [
      404,
      { code: 'NOT_FOUND', message: 'Không tìm thấy lịch hẹn LB-20261129-999.' },
      404,
      'Không tìm thấy lịch hẹn LB-20261129-999.',
    ],
    [
      422,
      { code: 'VALIDATION_ERROR', message: 'status: phải là completed hoặc no_show' },
      422,
      'status: phải là completed hoặc no_show',
    ],
    [400, { code: 'BAD_REQUEST', message: 'Sai yêu cầu' }, 422, 'Sai yêu cầu'],
  ])('chatbot %i giữ thông báo tiếng Việt của chatbot', (status, body, expectedStatus, expectedMessage) => {
    const error = chatbotErrorToException(status, body);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(expectedStatus);
    expect((error as HttpException).message).toBe(expectedMessage);
  });

  it('thân lỗi không có message (lỗi 422 mặc định của FastAPI): dùng thông báo dự phòng', () => {
    const error = chatbotErrorToException(422, { detail: [{ loc: ['body', 'status'], msg: 'bad' }] }) as HttpException;
    expect(error.getStatus()).toBe(422);
    expect(error.message).toBe('Dữ liệu lịch hẹn gửi lên không hợp lệ.');
    expect((chatbotErrorToException(404, undefined) as HttpException).message).toBe('Không tìm thấy lịch hẹn.');
  });

  it.each([500, 502, 503, 401, 403, 418])('chatbot %i: 503 SERVICE_UNAVAILABLE', (status) => {
    expect(chatbotErrorToException(status, { message: 'lỗi nội bộ' })).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      statusCode: 503,
    });
  });
});
