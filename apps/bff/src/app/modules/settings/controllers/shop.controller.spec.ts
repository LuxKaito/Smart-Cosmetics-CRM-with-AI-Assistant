import { firstValueFrom, of } from 'rxjs';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { ShopController, toPublicShopInfo } from './shop.controller';

const settings: ShopSettingsDto = {
  shop: {
    name: 'Cửa hàng Thử',
    address: '1 Đường Thử, TP. Hồ Chí Minh',
    hotline: '0900000000',
    email: 'cskh@example.test',
    mapsUrl: 'https://maps.example.test/1',
    openingHours: '08:00 - 22:00',
    websiteUrl: 'http://localhost:3000',
    highlights: [],
    socials: { facebook: null, instagram: null, tiktok: null, youtube: null, zalo: null },
    announcements: [],
  },
  shipping: {
    innerHcmFee: 1,
    nationwideFee: 2,
    freeShippingThreshold: 3,
    innerProvinces: ['Hồ Chí Minh'],
    innerDays: { min: 1, max: 2 },
    nationwideDays: { min: 3, max: 5 },
  },
  payment: { holdMinutes: 30, methods: { cod: true, sepay: true } },
  booking: {
    open: '09:00',
    close: '20:00',
    slotMinutes: 30,
    consultants: 2,
    leadMinutes: 120,
    maxDaysAhead: 14,
    maxActivePerCustomer: 2,
    services: [],
  },
  loyalty: { tiers: [{ name: 'Thành viên', minSpent: 0 }] },
  inventory: { lowStockThreshold: 10, bestSellerMinSold: 10 },
  updatedAt: '2026-11-28T08:00:00.000Z',
  updatedBy: 'admin@example.test',
};

describe('toPublicShopInfo', () => {
  it('chỉ có shop, shipping, booking: không lộ payment, updatedBy', () => {
    expect(toPublicShopInfo(settings)).toEqual({
      shop: settings.shop,
      shipping: settings.shipping,
      booking: settings.booking,
    });
  });
});

describe('ShopController', () => {
  it('trả phần công khai và cho trình duyệt giữ 60 giây', async () => {
    const client = { send: jest.fn(() => of({ data: settings })) } as unknown as TcpClient;
    const response = { set: jest.fn() };

    const result = await firstValueFrom(new ShopController(client).getShop(response as never, 'process-1'));

    expect(result.data).toEqual(toPublicShopInfo(settings));
    expect(response.set).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60');
  });
});
