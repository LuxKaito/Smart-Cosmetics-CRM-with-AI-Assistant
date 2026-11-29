import { HttpStatus } from '@nestjs/common';
import { lastValueFrom, Observable, of, throwError } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { ShopSettingsUpdateDto } from '@common/interfaces/gateway/settings/settings.dto';
import type { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { AdminSettingsController } from './admin-settings.controller';

const admin = { email: 'admin@example.test' } as AuthorizedUser;

const setup = (bookingReply: () => Observable<unknown>) => {
  const catalog = { send: jest.fn(() => of({ data: { booking: { rooms: ['Phòng 1'] } } })) };
  const booking = { send: jest.fn(bookingReply) };
  const controller = new AdminSettingsController(catalog as unknown as TcpClient, booking as unknown as TcpClient);
  const update = async (body: Record<string, unknown>) => {
    const result = await controller.updateSettings(body as ShopSettingsUpdateDto, admin, 'p-1');
    return result instanceof Observable ? lastValueFrom(result) : result;
  };
  return { catalog, booking, update };
};

const conflicts = (items: Array<{ seat: number; count: number; firstStartsAt: string }>) => () =>
  of({ data: { rooms: 1, conflicts: items } });

describe('AdminSettingsController.updateSettings: bớt phòng tư vấn', () => {
  it('còn lịch sắp tới ở phòng sắp bỏ: 409 BOOKING_ROOMS_IN_USE kèm danh sách, không ghi cài đặt', async () => {
    const { catalog, booking, update } = setup(
      conflicts([{ seat: 2, count: 3, firstStartsAt: '2026-12-02T09:00:00+07:00' }]),
    );

    await expect(update({ booking: { rooms: ['Phòng 1'] } })).rejects.toMatchObject({
      code: 'BOOKING_ROOMS_IN_USE',
      statusCode: HttpStatus.CONFLICT,
      details: { rooms: 1, conflicts: [{ seat: 2, count: 3, firstStartsAt: '2026-12-02T09:00:00+07:00' }] },
    });
    expect(booking.send).toHaveBeenCalledWith(TCP_REQUEST_MESSAGE.BOOKING.ROOMS_IN_USE, {
      data: { rooms: 1 },
      processId: 'p-1',
    });
    expect(catalog.send).not.toHaveBeenCalled();
  });

  it('không còn lịch ở phòng sắp bỏ: ghi cài đặt như cũ', async () => {
    const { catalog, update } = setup(conflicts([]));
    await expect(update({ booking: { rooms: ['Phòng 1'] } })).resolves.toMatchObject({ data: expect.anything() });
    expect(catalog.send).toHaveBeenCalledWith(TCP_REQUEST_MESSAGE.SETTINGS.UPDATE, {
      data: { payload: { booking: { rooms: ['Phòng 1'] } }, updatedBy: 'admin@example.test' },
      processId: 'p-1',
    });
  });

  it('không gửi danh sách phòng thì không hỏi booking', async () => {
    const { booking, catalog, update } = setup(conflicts([]));
    await update({ shop: { name: 'LuxBerry' } });
    expect(booking.send).not.toHaveBeenCalled();
    expect(catalog.send).toHaveBeenCalled();
  });

  it('booking không trả lời: vẫn ghi cài đặt (booking vẫn tính lịch ở phòng đã bỏ là chiếm chỗ)', async () => {
    const { catalog, update } = setup(() =>
      throwError(() => Object.assign(new Error('connect'), { code: 'ECONNREFUSED' })),
    );
    await update({ booking: { rooms: ['Phòng 1'] } });
    expect(catalog.send).toHaveBeenCalled();
  });
});
