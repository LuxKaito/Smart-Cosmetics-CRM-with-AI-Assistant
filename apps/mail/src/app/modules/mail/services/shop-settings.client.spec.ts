import { ConfigService } from '@nestjs/config';
import { NEVER, of, throwError } from 'rxjs';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { SHOP_SETTINGS_CACHE_MS, ShopSettingsClient } from './shop-settings.client';

const settings = (name: string) => ({ shop: { name } }) as ShopSettingsDto;

const setup = () => {
  const catalog = { send: jest.fn(), emit: jest.fn() };
  const config = { get: () => 50 } as unknown as ConfigService;
  const client = new ShopSettingsClient(catalog as unknown as TcpClient, config);
  let clock = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  const advance = (ms: number) => {
    clock += ms;
  };
  return { catalog, client, advance };
};

afterEach(() => jest.restoreAllMocks());

describe('ShopSettingsClient', () => {
  it('gọi catalog.settings.get qua TCP và dùng lại kết quả trong 60 giây', async () => {
    const { catalog, client, advance } = setup();
    catalog.send.mockReturnValue(of({ data: settings('LuxBerry Beauty') }));

    await expect(client.get()).resolves.toMatchObject({ shop: { name: 'LuxBerry Beauty' } });
    expect(catalog.send).toHaveBeenCalledWith(TCP_REQUEST_MESSAGE.SETTINGS.GET, { data: {} });

    advance(SHOP_SETTINGS_CACHE_MS - 1);
    await client.get();
    expect(catalog.send).toHaveBeenCalledTimes(1);

    catalog.send.mockReturnValue(of({ data: settings('Tên mới') }));
    advance(1);
    await expect(client.get()).resolves.toMatchObject({ shop: { name: 'Tên mới' } });
    expect(catalog.send).toHaveBeenCalledTimes(2);
  });

  it('catalog lỗi hoặc không trả lời: dùng bản gần nhất, chờ thêm một chu kỳ mới hỏi lại', async () => {
    const { catalog, client, advance } = setup();
    catalog.send.mockReturnValueOnce(of({ data: settings('LuxBerry Beauty') }));
    await client.get();

    advance(SHOP_SETTINGS_CACHE_MS);
    catalog.send.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    await expect(client.get()).resolves.toMatchObject({ shop: { name: 'LuxBerry Beauty' } });

    advance(SHOP_SETTINGS_CACHE_MS - 1);
    await client.get();
    expect(catalog.send).toHaveBeenCalledTimes(2);

    // Quá thời hạn chờ (cấu hình 50 ms trong test) cũng là lỗi.
    advance(1);
    catalog.send.mockReturnValueOnce(NEVER);
    await expect(client.get()).resolves.toMatchObject({ shop: { name: 'LuxBerry Beauty' } });
  });

  it('chưa từng đọc được: trả null, không ghi nhớ lỗi nên lần sau hỏi lại ngay', async () => {
    const { catalog, client } = setup();
    catalog.send.mockReturnValueOnce(throwError(() => new Error('ECONNREFUSED')));
    await expect(client.get()).resolves.toBeNull();

    catalog.send.mockReturnValueOnce(of({ data: null }));
    await expect(client.get()).resolves.toBeNull();

    catalog.send.mockReturnValueOnce(of({ data: settings('LuxBerry Beauty') }));
    await expect(client.get()).resolves.toMatchObject({ shop: { name: 'LuxBerry Beauty' } });
    expect(catalog.send).toHaveBeenCalledTimes(3);
  });

  it('nhiều thư cùng lúc chỉ gửi một yêu cầu tới catalog', async () => {
    const { catalog, client } = setup();
    catalog.send.mockReturnValue(of({ data: settings('LuxBerry Beauty') }));
    await Promise.all([client.get(), client.get(), client.get()]);
    expect(catalog.send).toHaveBeenCalledTimes(1);
  });
});
