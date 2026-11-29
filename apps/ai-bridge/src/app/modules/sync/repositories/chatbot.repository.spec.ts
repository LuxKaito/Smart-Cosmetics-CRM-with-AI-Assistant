import { ConfigService } from '@nestjs/config';
import { LoyaltyTiersGateway } from '../services/loyalty-tiers.gateway';
import { ChatbotOrderRow, ChatbotProductRow } from '../utils/chatbot-mapping.util';
import { ChatbotRepository } from './chatbot.repository';

/** Kết nối giả: ghi lại mọi câu lệnh, trả kết quả tối thiểu theo từng loại câu lệnh của upsertOrder. */
class FakeClient {
  readonly queries: { sql: string; params: unknown[] }[] = [];
  current: { status: string; customer_id: string } | null = null;
  paymentRowsChanged = 1;

  async query(sql: string, params: unknown[] = []) {
    this.queries.push({ sql, params });
    if (sql.startsWith('SELECT status, customer_id FROM orders')) return { rows: this.current ? [this.current] : [] };
    if (sql.includes('UPDATE orders SET payment_status')) return { rows: [], rowCount: this.paymentRowsChanged };
    if (sql.startsWith('SELECT product_id FROM products')) return { rows: [] };
    return { rows: [], rowCount: 1 };
  }

  release() {
    return undefined;
  }

  writes() {
    return this.queries.filter(({ sql }) => /^\s*(INSERT|UPDATE)/.test(sql) && !sql.includes('INSERT INTO customers'));
  }
}

const mockClient = new FakeClient();

jest.mock('pg', () => ({
  Pool: jest
    .fn()
    .mockImplementation(() => ({ connect: async () => mockClient, on: jest.fn(), end: jest.fn(), query: jest.fn() })),
}));

const row = (overrides: Partial<ChatbotOrderRow> = {}): ChatbotOrderRow => ({
  order_id: 'DH001430',
  customer_id: 'KH0401',
  customer_name: 'Trần Thị Ánh Nguyệt',
  order_date: '2026-11-27',
  status: 'Chờ xác nhận',
  channel: 'Website',
  payment_method: 'Chuyển khoản',
  payment_status: 'PAID' as ChatbotOrderRow['payment_status'],
  refund_required: false,
  shipping_address: '12 Lê Lợi',
  item_count: 1,
  subtotal: 100000,
  voucher_code: null,
  discount: 0,
  shipping_fee: 30000,
  total: 130000,
  items: [],
  ...overrides,
});

describe('ChatbotRepository.upsertOrder — cột thanh toán', () => {
  let repository: ChatbotRepository;

  beforeEach(() => {
    mockClient.queries.length = 0;
    mockClient.current = null;
    mockClient.paymentRowsChanged = 1;
    const config = { get: () => undefined } as unknown as ConfigService;
    const loyalty = { tiers: async () => null } as unknown as LoyaltyTiersGateway;
    repository = new ChatbotRepository(config, loyalty);
  });

  it('đơn mới ghi luôn payment_status và refund_required', async () => {
    const result = await repository.upsertOrder(row());
    const [insert] = mockClient.writes();
    expect(result.outcome).toBe('inserted');
    expect(insert.sql).toContain('payment_status, refund_required');
    expect(insert.params.slice(-2)).toEqual(['PAID', false]);
  });

  it('trạng thái tiến lên thì ghi trạng thái cùng hai cột thanh toán', async () => {
    mockClient.current = { status: 'Chờ thanh toán', customer_id: 'KH0401' };
    const result = await repository.upsertOrder(row());
    expect(result.outcome).toBe('updated');
    expect(mockClient.writes().map((q) => q.params)).toEqual([['DH001430', 'Chờ xác nhận', 'PAID', false]]);
  });

  it('cùng trạng thái mà thanh toán / cờ hoàn tiền đổi thì chỉ ghi hai cột đó', async () => {
    mockClient.current = { status: 'Đã huỷ', customer_id: 'KH0401' };
    const result = await repository.upsertOrder(row({ status: 'Đã huỷ', payment_status: null, refund_required: true }));
    const writes = mockClient.writes();
    expect(result.outcome).toBe('updated');
    expect(writes).toHaveLength(1);
    expect(writes[0].sql).toContain('IS DISTINCT FROM');
    expect(writes[0].params).toEqual(['DH001430', null, true]);

    mockClient.queries.length = 0;
    mockClient.paymentRowsChanged = 0; // đã đúng như sự kiện: không đổi gì
    expect((await repository.upsertOrder(row({ status: 'Đã huỷ', refund_required: true }))).outcome).toBe('unchanged');
  });

  it('sự kiện cũ (trạng thái lùi) không ghi gì, kể cả cột thanh toán', async () => {
    mockClient.current = { status: 'Đang giao', customer_id: 'KH0401' };
    const result = await repository.upsertOrder(row({ status: 'Chờ xác nhận', payment_status: null }));
    expect(result.outcome).toBe('stale');
    expect(mockClient.writes()).toEqual([]);
  });
});

describe('ChatbotRepository.upsertProduct — chữ mô tả', () => {
  const product = (overrides: Partial<ChatbotProductRow> = {}): ChatbotProductRow => ({
    product_id: 'SP001888',
    product_name_vn: 'Sữa Rửa Mặt CeraVe',
    product_name_en: null,
    brand: 'CeraVe',
    origin: 'Mỹ',
    category_group: null,
    category: null,
    skin_type: null,
    sale_price: 300000,
    original_price: null,
    stock_quantity: 5,
    sold_count: 1,
    is_active: true,
    image_url: null,
    product_url: 'http://localhost:3000/products/sp',
    description: 'Có tại LuxBerry Beauty',
    usage_instructions: 'Thoa đều',
    benefits: null,
    highlights: 'Nổi bật',
    ...overrides,
  });

  let repository: ChatbotRepository;
  let poolQuery: jest.Mock;

  beforeEach(() => {
    const config = { get: () => undefined } as unknown as ConfigService;
    const loyalty = { tiers: async () => null } as unknown as LoyaltyTiersGateway;
    repository = new ChatbotRepository(config, loyalty);
    poolQuery = (repository as unknown as { pool: { query: jest.Mock } }).pool.query;
    poolQuery.mockReset();
    poolQuery.mockResolvedValue({ rowCount: 1, rows: [{ inserted: false }] });
  });

  it('ghi bốn cột chữ: thêm mới ghi thẳng, cập nhật chỉ ghi đè khi có giá trị (COALESCE), và so sánh để bỏ ghi thừa', async () => {
    expect(await repository.upsertProduct(product())).toBe('updated');

    const [sql, params] = poolQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('description, usage_instructions, benefits, highlights)');
    for (const column of ['description', 'usage_instructions', 'benefits', 'highlights']) {
      expect(sql).toContain(`${column} = COALESCE(EXCLUDED.${column}, p.${column})`);
      expect(sql).toContain(`p.${column}`);
    }
    expect(params.slice(-4)).toEqual(['Có tại LuxBerry Beauty', 'Thoa đều', null, 'Nổi bật']);
    expect(params).toHaveLength(24);
  });

  it('không có gì đổi thì trả unchanged', async () => {
    poolQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    expect(await repository.upsertProduct(product())).toBe('unchanged');
  });
});
