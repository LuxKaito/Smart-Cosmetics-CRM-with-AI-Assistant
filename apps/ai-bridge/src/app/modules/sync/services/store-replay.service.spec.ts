import { ConfigService } from '@nestjs/config';
import { ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import { ChatbotRepository } from '../repositories/chatbot.repository';
import { KgRefreshService } from './kg-refresh.service';
import { StoreGateway } from './store.gateway';
import { StoreReplayService } from './store-replay.service';

const config = {
  get: (key: string) =>
    ({ 'BRIDGE_CONFIG.ONLY_CODES': [], 'BRIDGE_CONFIG.FRONTEND_URL': 'http://localhost:3000' })[key],
} as unknown as ConfigService;

const product = (code: string, isActive = true): ProductUpsertedEvent => ({
  code,
  name: `Sản phẩm ${code}`,
  nameEn: null,
  brand: null,
  origin: null,
  categoryGroup: null,
  category: null,
  skinType: null,
  salePrice: 100000,
  originalPrice: null,
  stockQuantity: 1,
  soldCount: 0,
  isActive,
  imageUrl: null,
});

const setup = () => {
  const store = { getCustomerSyncPage: jest.fn(), getProductSyncPage: jest.fn() };
  const repository = {
    upsertCustomer: jest.fn(async () => 'unchanged'),
    upsertProduct: jest.fn(async () => 'updated'),
    setNotifyEmailIfEmpty: jest.fn(),
  };
  const kg = {
    pushCodes: jest.fn(async (codes: string[]) => ({
      pushed: codes.length,
      updated: codes.length,
      deactivated: 0,
      missing: [],
      notPushed: [],
      unavailable: false,
    })),
  };
  const service = new StoreReplayService(
    store as unknown as StoreGateway,
    repository as unknown as ChatbotRepository,
    kg as unknown as KgRefreshService,
    config,
  );
  return { store, repository, kg, service };
};

describe('StoreReplayService.replayCustomers', () => {
  it('đọc hết các trang theo khoá, ghi khách thiếu/lệch, không bao giờ đụng email nhận thông báo', async () => {
    const { store, repository, service } = setup();
    store.getCustomerSyncPage
      .mockResolvedValueOnce({
        items: [{ customerCode: 'KH0402', email: 'a@example.test', name: 'A', phone: null }],
        nextAfterId: '402',
      })
      .mockResolvedValueOnce({
        items: [{ customerCode: 'KH0403', email: 'B@Example.Test', name: 'B', phone: '0901' }],
        nextAfterId: null,
      });
    repository.upsertCustomer.mockResolvedValueOnce('unchanged').mockResolvedValueOnce('inserted');

    const stats = await service.replayCustomers();

    expect(store.getCustomerSyncPage).toHaveBeenNthCalledWith(1, { afterId: null, limit: 200 });
    expect(store.getCustomerSyncPage).toHaveBeenNthCalledWith(2, { afterId: '402', limit: 200 });
    expect(repository.upsertCustomer).toHaveBeenLastCalledWith({
      customer_id: 'KH0403',
      full_name: 'B',
      email: 'b@example.test',
      phone: '0901',
    });
    expect(stats).toMatchObject({ total: 2, inserted: 1, unchanged: 1, failed: 0 });
    expect(repository.setNotifyEmailIfEmpty).not.toHaveBeenCalled();
  });

  it('lỗi dữ liệu của một khách được đếm, các khách khác vẫn chạy; database chatbot sập thì dừng cả lượt', async () => {
    const { store, repository, service } = setup();
    store.getCustomerSyncPage.mockResolvedValue({
      items: [
        { customerCode: 'KH0001', email: 'x@example.test', name: 'X', phone: null },
        { customerCode: 'KH0002', email: 'y@example.test', name: 'Y', phone: null },
      ],
      nextAfterId: null,
    });
    repository.upsertCustomer.mockRejectedValueOnce(Object.assign(new Error('check'), { code: '23514' }));
    await expect(service.replayCustomers()).resolves.toMatchObject({ total: 2, failed: 1, unchanged: 1 });

    repository.upsertCustomer.mockRejectedValue(
      Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
    );
    await expect(service.replayCustomers()).rejects.toThrow('ENOTFOUND');
  });
});

describe('StoreReplayService.resyncProducts', () => {
  it('ghi mọi sản phẩm (kể cả đã ẩn) với link cửa hàng rồi gửi mọi mã qua đường cập nhật đồ thị theo lô 200', async () => {
    const { store, repository, kg, service } = setup();
    store.getProductSyncPage
      .mockResolvedValueOnce({ items: [product('SP000001'), product('SP000002', false)], nextAfterId: '2' })
      .mockResolvedValueOnce({ items: [product('SP000003')], nextAfterId: null });
    repository.upsertProduct.mockResolvedValueOnce('unchanged');

    const stats = await service.resyncProducts();

    expect(store.getProductSyncPage).toHaveBeenNthCalledWith(2, { afterId: '2', limit: 200 });
    expect(repository.upsertProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: 'SP000002',
        is_active: false,
        product_url: 'http://localhost:3000/products/SP000002',
      }),
    );
    expect(kg.pushCodes).toHaveBeenCalledWith(['SP000001', 'SP000002', 'SP000003'], 200);
    expect(stats).toMatchObject({ total: 3, updated: 2, unchanged: 1, graph: { pushed: 3 } });
  });
});
