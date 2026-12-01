import { ConfigService } from '@nestjs/config';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { OrderEvent, ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import { ChatbotRepository } from '../repositories/chatbot.repository';
import { KgRefreshService } from './kg-refresh.service';
import { StoreGateway } from './store.gateway';
import { StoreReplayService } from './store-replay.service';

const config = {
  get: (key: string) =>
    ({
      'BRIDGE_CONFIG.ONLY_CODES': [],
      'BRIDGE_CONFIG.FRONTEND_URL': 'http://localhost:3000',
      'BRIDGE_CONFIG.ORDER_CHANNEL': 'Website',
    })[key],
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

const order = (orderCode: string, overrides: Partial<OrderEvent> = {}): OrderEvent => ({
  orderCode,
  customerCode: 'KH0401',
  customerName: 'Trần Thị Ánh Nguyệt',
  customerEmail: null,
  status: ORDER_STATUS.DELIVERED,
  paymentMethod: PAYMENT_METHOD.COD,
  paymentStatus: PAYMENT_STATUS.PAID,
  refundRequired: false,
  items: [{ productCode: 'SP000001', name: 'Kem', quantity: 2, unitPrice: 100000, lineTotal: 200000 }],
  subtotal: 200000,
  discount: 0,
  shippingFee: 30000,
  totalAmount: 230000,
  voucherCode: null,
  shippingAddress: '12 Lê Lợi',
  // 20:00 UTC = 03:00 ngày hôm sau giờ Việt Nam.
  createdAt: '2026-11-30T20:00:00.000Z',
  ...overrides,
});

const setup = (onlyCodes: string[] = []) => {
  const store = { getCustomerSyncPage: jest.fn(), getProductSyncPage: jest.fn(), getOrderSyncPage: jest.fn() };
  const repository = {
    upsertCustomer: jest.fn(async () => 'unchanged'),
    upsertProduct: jest.fn(async () => 'updated'),
    replaceOrder: jest.fn(async () => ({ outcome: 'updated', missingProducts: [], aggregatesUpdated: false })),
    listOrderIds: jest.fn(async () => [] as string[]),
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
    onlyCodes.length > 0
      ? ({
          get: (key: string) => (key === 'BRIDGE_CONFIG.ONLY_CODES' ? onlyCodes : config.get(key)),
        } as unknown as ConfigService)
      : config,
  );
  return { store, repository, kg, service };
};

describe('StoreReplayService.replayCustomers', () => {
  it('đọc hết các trang theo khoá, ghi khách thiếu/lệch', async () => {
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
    expect(kg.pushCodes).toHaveBeenCalledWith(['SP000001', 'SP000002', 'SP000003']);
    expect(stats).toMatchObject({ total: 3, updated: 2, unchanged: 1, graph: { pushed: 3 } });
  });
});

describe('StoreReplayService.resyncOrders', () => {
  it('đọc hết các trang đơn, đổi bằng toChatbotOrder rồi ghi đè; đếm đơn chỉ có bên chatbot (không xoá)', async () => {
    const { store, repository, service } = setup();
    store.getOrderSyncPage
      .mockResolvedValueOnce({
        items: [order('DH000001', { status: ORDER_STATUS.CANCELLED, paymentMethod: PAYMENT_METHOD.SEPAY })],
        nextAfterId: '1',
      })
      .mockResolvedValueOnce({ items: [order('DH001430')], nextAfterId: null });
    repository.replaceOrder
      .mockResolvedValueOnce({ outcome: 'updated', missingProducts: ['SP000001'], aggregatesUpdated: true })
      .mockResolvedValueOnce({ outcome: 'inserted', missingProducts: [], aggregatesUpdated: true });
    repository.listOrderIds.mockResolvedValue(['DH000001', 'DH000002', 'DH001430']);

    const stats = await service.resyncOrders();

    expect(store.getOrderSyncPage).toHaveBeenNthCalledWith(1, { afterId: null, limit: 200 });
    expect(store.getOrderSyncPage).toHaveBeenNthCalledWith(2, { afterId: '1', limit: 200 });
    expect(repository.replaceOrder).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        order_id: 'DH000001',
        order_date: '2026-12-01',
        status: 'Đã huỷ',
        payment_method: 'Chuyển khoản',
        total: 230000,
        items: [expect.objectContaining({ product_id: 'SP000001', quantity: 2 })],
      }),
    );
    expect(stats).toEqual({
      total: 2,
      inserted: 1,
      updated: 1,
      unchanged: 0,
      skipped: 0,
      failed: 0,
      // Hai đơn cùng một khách: đếm một khách.
      customersRecomputed: 1,
      itemsSkipped: 1,
      notInStore: 1,
    });
  });

  it('đơn lệch khách bên chatbot và đơn ngoài bộ lọc chạy thử được đếm là bỏ qua; lỗi dữ liệu đếm, chatbot sập thì dừng', async () => {
    const { store, repository, service } = setup(['DH0000', 'KH04']);
    store.getOrderSyncPage.mockResolvedValue({
      items: [order('DH000001'), order('DH000002'), order('DH000003'), order('DH001430')],
      nextAfterId: null,
    });
    repository.replaceOrder
      .mockResolvedValueOnce({ outcome: 'mismatch', missingProducts: [], aggregatesUpdated: false })
      .mockRejectedValueOnce(Object.assign(new Error('check'), { code: '23514' }))
      .mockResolvedValueOnce({ outcome: 'unchanged', missingProducts: [], aggregatesUpdated: false });
    // DH001430 ngoài bộ lọc: không ghi, và cũng không tính là "chỉ có bên chatbot".
    repository.listOrderIds.mockResolvedValue(['DH000001', 'DH000009', 'DH001999']);

    await expect(service.resyncOrders()).resolves.toMatchObject({
      total: 4,
      skipped: 2,
      failed: 1,
      unchanged: 1,
      notInStore: 1,
    });
    expect(repository.replaceOrder).toHaveBeenCalledTimes(3);

    repository.replaceOrder.mockRejectedValue(
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    );
    await expect(service.resyncOrders()).rejects.toThrow('ECONNREFUSED');
  });
});
