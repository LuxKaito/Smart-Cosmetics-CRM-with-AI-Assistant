import { NEVER, of, throwError } from 'rxjs';
import { Repository } from 'typeorm';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { StockReservation } from '../../stock/entities/stock-reservation.entity';
import { PurchaseVerifierService } from './purchase-verifier.service';

// @nestjs/typeorm 12 chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được. Test này tự truyền repository giả
// vào constructor, nên chỉ cần thay decorator @InjectRepository bằng một decorator rỗng.
jest.mock('@nestjs/typeorm', () => ({ InjectRepository: () => () => undefined }));

const product = { id: '10', code: 'SP000010' };

/** Dựng service với bảng giữ hàng giả và client TCP giả tới dịch vụ order. */
const build = (committed: Partial<StockReservation> | null, send: jest.Mock) => {
  const reservations = { findOne: jest.fn().mockResolvedValue(committed) };
  const service = new PurchaseVerifierService(
    reservations as unknown as Repository<StockReservation>,
    { send, emit: jest.fn() } as unknown as TcpClient,
  );
  return { service, reservations };
};

describe('PurchaseVerifierService', () => {
  afterEach(() => jest.useRealTimers());

  it('có bản ghi giữ hàng đã chốt thì xác nhận ngay bằng dữ liệu của catalog, không gọi order', async () => {
    const send = jest.fn();
    const { service, reservations } = build({ id: '1', orderCode: 'DH001500' }, send);

    await expect(service.check('KH0001', product)).resolves.toEqual({ status: 'PURCHASED', orderCode: 'DH001500' });
    expect(reservations.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { customerCode: 'KH0001', productId: '10', status: 'COMMITTED' } }),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('không có thì hỏi order bằng mã khách và mã sản phẩm', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { purchased: true, orderCode: 'DH000012' } }));
    const { service } = build(null, send);

    await expect(service.check('KH0119', product)).resolves.toEqual({ status: 'PURCHASED', orderCode: 'DH000012' });
    expect(send).toHaveBeenCalledWith(
      'order.has_purchased_product',
      expect.objectContaining({ data: { customerCode: 'KH0119', productCode: 'SP000010' } }),
    );
  });

  it('order trả lời chưa mua', async () => {
    const send = jest.fn().mockReturnValue(of({ data: { purchased: false, orderCode: null } }));
    await expect(build(null, send).service.check('KH0001', product)).resolves.toEqual({ status: 'NOT_PURCHASED' });
  });

  it('order báo lỗi hoặc không kết nối được: chưa biết, không phải chưa mua', async () => {
    const send = jest
      .fn()
      .mockReturnValue(throwError(() => 'There is no matching message handler defined in the remote service.'));
    await expect(build(null, send).service.check('KH0001', product)).resolves.toEqual({ status: 'UNKNOWN' });
  });

  it('order không trả lời trong 3 giây: chưa biết', async () => {
    jest.useFakeTimers();
    const { service } = build(null, jest.fn().mockReturnValue(NEVER));

    const pending = service.check('KH0001', product);
    await jest.advanceTimersByTimeAsync(3001);

    await expect(pending).resolves.toEqual({ status: 'UNKNOWN' });
  });
});
