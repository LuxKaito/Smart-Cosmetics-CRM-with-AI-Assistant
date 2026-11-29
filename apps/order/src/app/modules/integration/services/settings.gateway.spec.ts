import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { ShopSettingsTcpResponse } from '@common/interfaces/tcp/settings';
import { SETTINGS_CACHE_TTL_MS, SettingsGateway } from './settings.gateway';

const settings = (nationwideFee: number): ShopSettingsTcpResponse => ({
  shop: {
    name: 'Cửa hàng Thử',
    address: '1 Đường Thử',
    hotline: '0900000000',
    email: 'cskh@example.test',
    mapsUrl: 'https://maps.example.test/1',
    openingHours: '08:00 - 22:00',
    websiteUrl: 'http://localhost:3000',
    highlights: [],
    socials: { facebook: null, instagram: null, tiktok: null, youtube: null, zalo: null },
    announcements: [],
    featuredCategories: [],
  },
  shipping: {
    innerHcmFee: 11_000,
    nationwideFee,
    freeShippingThreshold: 333_000,
    innerProvinces: ['Hồ Chí Minh'],
    innerDays: { min: 1, max: 2 },
    nationwideDays: { min: 3, max: 5 },
  },
  payment: { holdMinutes: 17, methods: { cod: true, sepay: true } },
  booking: {
    open: '09:00',
    close: '20:00',
    slotMinutes: 30,
    consultants: 2,
    rooms: ['Phòng tư vấn 1', 'Phòng tư vấn 2'],
    leadMinutes: 120,
    maxDaysAhead: 14,
    maxActivePerCustomer: 2,
    services: [],
  },
  loyalty: { tiers: [{ name: 'Thành viên', minSpent: 0 }] },
  inventory: { lowStockThreshold: 10, bestSellerMinSold: 10 },
  updatedAt: '2026-11-28T08:00:00.000Z',
  updatedBy: null,
});

const setup = () => {
  const send = jest.fn();
  const client = { send, emit: send } as unknown as TcpClient;
  const config = { get: () => 50 } as unknown as ConfigService;
  return { gateway: new SettingsGateway(client, config), send };
};

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as RpcException).getError() as { code: string; statusCode: number };
  }
  throw new Error('Lời gọi không ném lỗi');
};

const START = new Date('2026-11-28T08:00:00.000Z').getTime();

describe('SettingsGateway', () => {
  beforeEach(() => jest.useFakeTimers({ now: START }));
  afterEach(() => jest.useRealTimers());

  it('gọi catalog.settings.get và giữ kết quả 60 giây', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of(Response.success(settings(44_000))));

    expect((await gateway.get('p-1')).shipping.nationwideFee).toBe(44_000);
    await gateway.get('p-2');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('catalog.settings.get', { data: {}, processId: 'p-1' });

    send.mockReturnValue(of(Response.success(settings(55_000))));
    jest.setSystemTime(START + SETTINGS_CACHE_TTL_MS + 1);
    expect((await gateway.get()).shipping.nationwideFee).toBe(55_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('nhiều lời gọi cùng lúc khi chưa có cache chỉ gọi catalog một lần', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of(Response.success(settings(44_000))));

    await Promise.all([gateway.get(), gateway.get(), gateway.get()]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('catalog lỗi mà đã có bản đọc trước: dùng bản đó', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of(Response.success(settings(44_000))));
    await gateway.get();

    jest.setSystemTime(START + SETTINGS_CACHE_TTL_MS + 1);
    send.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));
    expect((await gateway.get()).shipping.nationwideFee).toBe(44_000);
  });

  it('catalog lỗi và chưa từng đọc được: SETTINGS_UNAVAILABLE 503, không có số dự phòng', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(throwError(() => new Error('ECONNREFUSED')));

    expect(await errorOf(gateway.get())).toMatchObject({ code: 'SETTINGS_UNAVAILABLE', statusCode: 503 });
  });

  it('không lưu lỗi: lần sau catalog chạy lại thì đọc được ngay', async () => {
    const { gateway, send } = setup();
    send.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    await errorOf(gateway.get());

    send.mockReturnValue(of(Response.success(settings(44_000))));
    expect((await gateway.get()).payment.holdMinutes).toBe(17);
  });

  it('catalog trả cài đặt thiếu số liệu thì coi như không đọc được', async () => {
    const { gateway, send } = setup();
    send.mockReturnValue(of(Response.success({ shop: { name: 'x' }, shipping: {} })));

    expect(await errorOf(gateway.get())).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
  });

  it.each([
    ['tỉnh nội thành', (value: ShopSettingsTcpResponse) => ({ ...value.shipping, innerProvinces: undefined })],
    ['số ngày giao nội thành', (value: ShopSettingsTcpResponse) => ({ ...value.shipping, innerDays: undefined })],
    ['số ngày giao toàn quốc', (value: ShopSettingsTcpResponse) => ({ ...value.shipping, nationwideDays: { min: 3 } })],
  ])('thiếu %s thì coi như không đọc được, không tự đặt số ngày', async (_label, shippingOf) => {
    const { gateway, send } = setup();
    const value = settings(44_000);
    send.mockReturnValue(of(Response.success({ ...value, shipping: shippingOf(value) })));

    expect(await errorOf(gateway.get())).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
  });

  it('thiếu công tắc phương thức thanh toán thì coi như không đọc được, không tự bật', async () => {
    const { gateway, send } = setup();
    const value = settings(44_000);
    send.mockReturnValue(of(Response.success({ ...value, payment: { holdMinutes: 17 } })));

    expect(await errorOf(gateway.get())).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
  });
});
