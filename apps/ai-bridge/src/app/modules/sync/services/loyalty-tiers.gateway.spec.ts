import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { LOYALTY_CACHE_TTL_MS, LoyaltyTiersGateway } from './loyalty-tiers.gateway';

const tiers = [
  { name: 'Thành viên', minSpent: 0 },
  { name: 'Vàng', minSpent: 6_000_000 },
];

const setup = () => {
  const send = jest.fn();
  const client = { send, emit: send } as unknown as TcpClient;
  const config = { get: () => 50 } as unknown as ConfigService;
  return { gateway: new LoyaltyTiersGateway(client, config), send };
};

const START = new Date('2026-11-29T08:00:00.000Z').getTime();

describe('LoyaltyTiersGateway', () => {
  beforeEach(() => jest.useFakeTimers({ now: START }));
  afterEach(() => jest.useRealTimers());

  it('đọc loyalty.tiers qua catalog.settings.get và giữ 5 phút', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of({ data: { loyalty: { tiers } } }));

    expect(await gateway.tiers()).toEqual(tiers);
    await gateway.tiers();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('catalog.settings.get', { data: {} });

    jest.setSystemTime(START + LOYALTY_CACHE_TTL_MS + 1);
    send.mockReturnValue(of({ data: { loyalty: { tiers: [{ name: 'VIP', minSpent: 0 }] } } }));
    expect(await gateway.tiers()).toEqual([{ name: 'VIP', minSpent: 0 }]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('nhiều lời gọi cùng lúc chỉ hỏi catalog một lần', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of({ data: { loyalty: { tiers } } }));

    await Promise.all([gateway.tiers(), gateway.tiers(), gateway.tiers()]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('catalog lỗi mà đã có bản đọc trước: dùng bản gần nhất, không ném lỗi', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of({ data: { loyalty: { tiers } } }));
    await gateway.tiers();

    jest.setSystemTime(START + LOYALTY_CACHE_TTL_MS + 1);
    send.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
    expect(await gateway.tiers()).toEqual(tiers);
  });

  it('chưa từng đọc được: null (không đoán ngưỡng), lần sau catalog chạy lại thì đọc được ngay', async () => {
    const { gateway, send } = setup();
    send.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    expect(await gateway.tiers()).toBeNull();

    send.mockReturnValue(of({ data: { loyalty: { tiers } } }));
    expect(await gateway.tiers()).toEqual(tiers);
  });

  it('cài đặt thiếu hoặc sai loyalty.tiers: coi như không đọc được', async () => {
    const { gateway, send } = setup();
    send.mockReturnValueOnce(of({ data: { loyalty: {} } }));
    expect(await gateway.tiers()).toBeNull();

    send.mockReturnValueOnce(of({ data: { loyalty: { tiers: [{ name: '', minSpent: 0 }, { name: 'X' }] } } }));
    expect(await gateway.tiers()).toBeNull();
  });
});
