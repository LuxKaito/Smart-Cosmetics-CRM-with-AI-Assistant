import { ConfigService } from '@nestjs/config';
import { KG_CUSTOMERS_PATH, KG_PRODUCTS_PATH, KgRefreshService } from './kg-refresh.service';
import { StoreGateway } from './store.gateway';

const config = {
  get: (key: string) =>
    ({
      'CHATBOT_API.URL': 'http://chatbot-api:8000',
      'CHATBOT_API.KG_FLUSH_SIZE': 3,
      'CHATBOT_API.KG_FLUSH_INTERVAL_MS': 30_000,
      'CHATBOT_API.HTTP_TIMEOUT_MS': 5_000,
    })[key],
} as unknown as ConfigService;

const reply = (status: number, body: unknown = {}) =>
  ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;

const setup = () => {
  const store = { createServiceToken: jest.fn(async () => ({ token: 'tok-1', expiresIn: 300 })) };
  const service = new KgRefreshService(store as unknown as StoreGateway, config);
  const fetchMock = jest.spyOn(globalThis, 'fetch');
  return { store, service, fetchMock };
};

afterEach(() => jest.restoreAllMocks());

describe('KgRefreshService', () => {
  it('đủ cỡ lô thì gửi ngay, đúng đường, đúng thân, mang token dịch vụ; 200 thì bỏ mã khỏi hàng chờ', async () => {
    const { store, service, fetchMock } = setup();
    fetchMock.mockResolvedValue(reply(200, { updated: 3, deactivated: 0, missing: [] }));

    service.enqueue('SP000001');
    service.enqueue('SP000002');
    expect(fetchMock).not.toHaveBeenCalled();
    service.enqueue('SP000003');
    await service.flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`http://chatbot-api:8000${KG_PRODUCTS_PATH}`);
    expect(JSON.parse(init.body as string)).toEqual({ product_ids: ['SP000001', 'SP000002', 'SP000003'] });
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer tok-1');
    expect(service.size).toBe(0);
    expect(store.createServiceToken).toHaveBeenCalledTimes(1);
  });

  it('404/501 (chatbot chưa có đường này): cảnh báo đúng một lần, giữ mã, không ném lỗi', async () => {
    const { service, fetchMock } = setup();
    const warn = jest
      .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation(() => undefined);
    fetchMock.mockResolvedValue(reply(404));

    service.enqueue('SP000001');
    await service.flush();
    // Hết thời gian chờ thăm dò để lần flush sau thử lại ngay.
    (service as unknown as { probeAfter: number }).probeAfter = 0;
    service.enqueue('SP000002');
    await service.flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(service.size).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('chatbot chưa có đường này thì không gọi lại trong vòng 5 phút', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockResolvedValue(reply(501));
    service.enqueue('SP000001');
    await service.flush();
    await service.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('lỗi mạng hoặc 5xx: giữ mã cho lần sau; lần sau thành công thì gửi đủ', async () => {
    const { service, fetchMock } = setup();
    fetchMock
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(reply(503))
      .mockResolvedValue(reply(200, { updated: 1, deactivated: 0, missing: [] }));
    service.enqueue('SP000001');
    await service.flush();
    await service.flush();
    expect(service.size).toBe(1);
    await service.flush();
    expect(service.size).toBe(0);
  });

  it('401 thì bỏ token đang giữ để lần sau xin token mới', async () => {
    const { store, service, fetchMock } = setup();
    fetchMock
      .mockResolvedValueOnce(reply(401))
      .mockResolvedValue(reply(200, { updated: 1, deactivated: 0, missing: [] }));
    service.enqueue('SP000001');
    await service.flush();
    await service.flush();
    expect(store.createServiceToken).toHaveBeenCalledTimes(2);
    expect(service.size).toBe(0);
  });

  it('mã được xếp lại trong lúc đang gửi (sản phẩm vừa đổi tiếp) không bị mất', async () => {
    const { service, fetchMock } = setup();
    fetchMock
      .mockImplementationOnce(async () => {
        service.enqueue('SP000001');
        return reply(200, { updated: 1, deactivated: 0, missing: [] });
      })
      .mockResolvedValue(reply(200, { updated: 1, deactivated: 0, missing: [] }));
    service.enqueue('SP000001');
    await service.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toEqual({
      product_ids: ['SP000001'],
    });
    expect(service.size).toBe(0);
  });

  it('pushCodes gửi theo lô, cộng kết quả; dừng ở lô bị từ chối và trả các mã chưa gửi', async () => {
    const { service, fetchMock } = setup();
    fetchMock
      .mockResolvedValueOnce(reply(200, { updated: 2, deactivated: 0, missing: [] }))
      .mockResolvedValueOnce(reply(200, { updated: 1, deactivated: 1, missing: ['SP000004'] }))
      .mockResolvedValueOnce(reply(404));
    const codes = ['SP000001', 'SP000002', 'SP000003', 'SP000004', 'SP000005', 'SP000006'];
    const summary = await service.pushCodes(codes, 2);
    expect(summary).toEqual({
      pushed: 4,
      updated: 3,
      deactivated: 1,
      missing: ['SP000004'],
      notPushed: ['SP000005', 'SP000006'],
      unavailable: true,
    });
  });

  it('mã khách gửi sang đường riêng, thân customer_ids; cùng một lượt flush với mã sản phẩm', async () => {
    const { service, fetchMock } = setup();
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith(KG_CUSTOMERS_PATH)
        ? reply(200, { customers: 1, orders: 11, missing: [], missing_products: [] })
        : reply(200, { updated: 1, deactivated: 0, missing: [] }),
    );
    service.enqueueCustomer('KH0470');
    service.enqueueCustomer('KH0470');
    service.enqueue('SP000001');
    await service.flush();
    const calls = fetchMock.mock.calls.map(([url, init]) => [
      String(url),
      JSON.parse((init as RequestInit).body as string),
    ]);
    expect(calls).toContainEqual([`http://chatbot-api:8000${KG_CUSTOMERS_PATH}`, { customer_ids: ['KH0470'] }]);
    expect(calls).toContainEqual([`http://chatbot-api:8000${KG_PRODUCTS_PATH}`, { product_ids: ['SP000001'] }]);
    expect(service.size).toBe(0);
    expect(service.customerSize).toBe(0);
  });

  it('chatbot chưa có đường khách (404): giữ mã khách, không chặn việc gửi mã sản phẩm', async () => {
    const { service, fetchMock } = setup();
    jest
      .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
      .mockImplementation(() => undefined);
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith(KG_CUSTOMERS_PATH) ? reply(404) : reply(200, { updated: 1, deactivated: 0, missing: [] }),
    );
    service.enqueueCustomer('KH0470');
    service.enqueue('SP000001');
    await service.flush();
    expect(service.customerSize).toBe(1);
    expect(service.size).toBe(0);
  });
});
