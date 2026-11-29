import { HttpStatus } from '@nestjs/common';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { StaffCreateAppointmentDto } from '@common/interfaces/gateway/booking/booking.dto';
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { BusinessError } from '../../auth/utils/tcp.util';
import { BookingClient } from '../client/booking.client';
import { CustomerDirectoryService } from '../services/customer-directory.service';
import { StaffBookingController } from './staff-booking.controller';

const staff = { id: 'u-staff', email: 'staff@luxberry.local' } as AuthorizedUser;

const customer = (overrides: Partial<CustomerSummaryTcpResponse> = {}): CustomerSummaryTcpResponse => ({
  id: 'u-1',
  customerCode: 'KH0001',
  email: 'lan@example.test',
  name: 'Trần Thị Lan',
  phone: '0901234567',
  isBlocked: false,
  emailVerified: true,
  ...overrides,
});

const body = (overrides: Partial<StaffCreateAppointmentDto> = {}): StaffCreateAppointmentDto => ({
  customerCode: 'KH0001',
  serviceCode: 'soi_da',
  startsAt: '2026-12-02T10:00:00+07:00',
  ...overrides,
});

const setup = (lookup: () => Promise<CustomerSummaryTcpResponse | null>) => {
  const send = jest.fn(async (_pattern: string, data: Record<string, unknown>) => ({
    code: 'LH-20261202-001',
    seat: data['seat'] ?? 1,
  }));
  const findByCode = jest.fn(lookup);
  const controller = new StaffBookingController(
    { send } as unknown as BookingClient,
    { findByCode } as unknown as CustomerDirectoryService,
  );
  return { controller, send, findByCode };
};

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as { code: string; statusCode: number };
  }
  throw new Error('Lời gọi không ném lỗi');
};

describe('StaffBookingController.create (nhân viên đặt hộ)', () => {
  it('lấy tên, email, điện thoại từ tài khoản khách; chỉ chuyển các trường của hợp đồng; source = staff', async () => {
    const { controller, send, findByCode } = setup(async () => customer());

    const result = await controller.create(
      { ...body({ seat: 2, note: 'Khách gọi điện' }), customerName: 'Tên giả', source: 'web' } as never,
      staff,
      'p-1',
    );

    expect(findByCode).toHaveBeenCalledWith('KH0001', 'p-1');
    expect(send).toHaveBeenCalledWith(
      'booking.staff.create',
      {
        customerCode: 'KH0001',
        customerName: 'Trần Thị Lan',
        customerEmail: 'lan@example.test',
        customerPhone: '0901234567',
        serviceCode: 'soi_da',
        startsAt: '2026-12-02T10:00:00+07:00',
        seat: 2,
        note: 'Khách gọi điện',
        source: 'staff',
        actor: { role: 'staff', id: 'u-staff', email: 'staff@luxberry.local' },
      },
      'p-1',
    );
    expect(result).toMatchObject({ statusCode: HttpStatus.CREATED, data: { code: 'LH-20261202-001', seat: 2 } });
  });

  it('không tìm thấy khách: 404 CUSTOMER_NOT_FOUND, không đặt', async () => {
    const { controller, send } = setup(async () => null);
    expect(await errorOf(controller.create(body(), staff, 'p-1'))).toMatchObject({
      code: 'CUSTOMER_NOT_FOUND',
      statusCode: 404,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('khách bị khoá: 422 CUSTOMER_BLOCKED, không đặt', async () => {
    const { controller, send } = setup(async () => customer({ isBlocked: true }));
    expect(await errorOf(controller.create(body(), staff, 'p-1'))).toMatchObject({
      code: 'CUSTOMER_BLOCKED',
      statusCode: 422,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('user-access không trả lời: 503 ném tiếp (không đặt với thông tin khách thiếu)', async () => {
    const { controller, send } = setup(async () => {
      throw new BusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
    });
    expect(await errorOf(controller.create(body(), staff, 'p-1'))).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      statusCode: 503,
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('StaffBookingController.list', () => {
  it('gửi khoảng ngày from / to cho booking', async () => {
    const { controller, send } = setup(async () => null);
    await controller.list({ from: '2026-11-30', to: '2026-12-06' }, staff, 'p-1');
    expect(send).toHaveBeenCalledWith(
      'booking.staff.list',
      { from: '2026-11-30', to: '2026-12-06', actor: { role: 'staff', id: 'u-staff', email: 'staff@luxberry.local' } },
      'p-1',
    );
  });

  it('cách gọi cũ ?date=: from = to = date', async () => {
    const { controller, send } = setup(async () => null);
    await controller.list({ date: '2026-12-01' }, staff, 'p-1');
    expect(send.mock.calls[0][1]).toMatchObject({ from: '2026-12-01', to: '2026-12-01' });
  });

  it('dài hơn 7 ngày: 400, không gọi booking', async () => {
    const { controller, send } = setup(async () => null);
    expect(await errorOf(controller.list({ from: '2026-11-30', to: '2026-12-07' }, staff, 'p-1'))).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
    expect(send).not.toHaveBeenCalled();
  });
});
