import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { BookingCustomerTcpRequest } from '@common/interfaces/tcp/booking';
import { BookingClient } from '../client/booking.client';
import { CustomerBookingService } from './customer-booking.service';

const customer: BookingCustomerTcpRequest = {
  customerCode: 'KH0412',
  customerName: 'Nguyễn Thị A',
  customerEmail: 'a@example.test',
  customerPhone: null,
  source: 'chatbot',
  actor: { role: 'customer', id: 'KH0412', email: 'a@example.test' },
};

describe('CustomerBookingService', () => {
  let send: jest.Mock;
  let service: CustomerBookingService;

  beforeEach(() => {
    send = jest.fn().mockResolvedValue({});
    service = new CustomerBookingService({ send } as unknown as BookingClient);
  });

  it('đặt lịch: chỉ lấy serviceCode, startsAt, note từ thân; mã khách lạ trong thân bị bỏ', async () => {
    const body = {
      serviceCode: 'soi_da',
      startsAt: '2026-12-01T09:00:00+07:00',
      note: 'Da dầu',
      customerCode: 'KH0001',
      source: 'staff',
    };

    await service.create(customer, body as never, 'p-1');

    expect(send).toHaveBeenCalledWith(
      TCP_REQUEST_MESSAGE.BOOKING.CREATE,
      { ...customer, serviceCode: 'soi_da', startsAt: '2026-12-01T09:00:00+07:00', note: 'Da dầu' },
      'p-1',
    );
  });

  it('xem, đổi giờ, huỷ: mã lịch được chuẩn hoá, phần khách giữ nguyên', async () => {
    await service.get(customer, ' lh-20261201-001 ', 'p-1');
    await service.reschedule(customer, 'LH-20261201-001', { startsAt: '2026-12-02T14:00:00+07:00' }, 'p-2');
    await service.cancel(customer, 'LH-20261201-001', { reason: 'Bận việc đột xuất' }, 'p-3');

    expect(send.mock.calls).toEqual([
      [TCP_REQUEST_MESSAGE.BOOKING.GET, { ...customer, code: 'LH-20261201-001' }, 'p-1'],
      [
        TCP_REQUEST_MESSAGE.BOOKING.RESCHEDULE,
        { ...customer, code: 'LH-20261201-001', startsAt: '2026-12-02T14:00:00+07:00' },
        'p-2',
      ],
      [
        TCP_REQUEST_MESSAGE.BOOKING.CANCEL,
        { ...customer, code: 'LH-20261201-001', reason: 'Bận việc đột xuất' },
        'p-3',
      ],
    ]);
  });

  it('mã lịch sai dạng: 404, không gọi booking', async () => {
    await expect(service.get(customer, '../x', 'p-1')).rejects.toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
      statusCode: 404,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('khung giờ: chỉ gửi service và date', async () => {
    await service.slots({ service: 'soi_da', date: '2026-12-01', extra: 1 } as never, 'p-1');

    expect(send).toHaveBeenCalledWith(
      TCP_REQUEST_MESSAGE.BOOKING.SLOTS,
      { service: 'soi_da', date: '2026-12-01' },
      'p-1',
    );
  });
});
