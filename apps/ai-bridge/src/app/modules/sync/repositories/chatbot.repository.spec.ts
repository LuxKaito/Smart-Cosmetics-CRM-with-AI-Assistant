import { ConfigService } from '@nestjs/config';
import { LoyaltyTiersGateway } from '../services/loyalty-tiers.gateway';
import { ChatbotOrderRow, ChatbotProductRow } from '../utils/chatbot-mapping.util';
import { ChatbotRepository } from './chatbot.repository';

/** Kết nối giả: ghi lại mọi câu lệnh, trả kết quả tối thiểu theo từng loại câu lệnh của upsertOrder. */
class FakeClient {
  readonly queries: { sql: string; params: unknown[] }[] = [];
  current: { status: string; customer_id: string } | null = null;
  paymentRowsChanged = 1;
  variantRows: Record<string, unknown>[] = [];

  async query(sql: string, params: unknown[] = []) {
    this.queries.push({ sql, params });
    if (sql.startsWith('SELECT status, customer_id FROM orders')) return { rows: this.current ? [this.current] : [] };
    if (sql.includes('UPDATE orders SET payment_status')) return { rows: [], rowCount: this.paymentRowsChanged };
    if (sql.startsWith('SELECT product_id FROM products')) return { rows: [] };
    if (sql.startsWith('SELECT variant_id, variant_title')) return { rows: this.variantRows };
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

describe('ChatbotRepository.upsertProduct — biến thể vào bảng product_variants có sẵn của chatbot', () => {
  const product = (variants: ChatbotProductRow['variants']): ChatbotProductRow => ({
    product_id: 'SP002126',
    product_name_vn: 'Sữa chống nắng bí đao',
    product_name_en: null,
    brand: 'Cocoon',
    origin: null,
    category_group: null,
    category: null,
    skin_type: null,
    sale_price: 170000,
    original_price: 210000,
    stock_quantity: 72,
    sold_count: 0,
    is_active: true,
    image_url: null,
    product_url: 'http://localhost:3000/products/sp',
    description: null,
    usage_instructions: null,
    benefits: null,
    highlights: null,
    variants,
  });
  const variant = (id: string, title: string, salePrice: number, inventory: number) => ({
    variant_id: id,
    variant_title: title,
    option1: title,
    option2: null,
    option3: null,
    sku: null,
    sale_price: salePrice,
    original_price: null,
    available: inventory > 0,
    inventory_quantity: inventory,
  });

  let repository: ChatbotRepository;
  let poolQuery: jest.Mock;

  beforeEach(() => {
    mockClient.queries.length = 0;
    mockClient.variantRows = [];
    const config = { get: () => undefined } as unknown as ConfigService;
    const loyalty = { tiers: async () => null } as unknown as LoyaltyTiersGateway;
    repository = new ChatbotRepository(config, loyalty);
    poolQuery = (repository as unknown as { pool: { query: jest.Mock } }).pool.query;
    poolQuery.mockReset();
    // Dòng products không đổi gì.
    poolQuery.mockResolvedValue({ rowCount: 0, rows: [] });
  });

  it('khớp theo tên biến thể (khoá của chatbot là id của web nguồn): cập nhật giá, còn hàng; biến thể mới thì thêm', async () => {
    mockClient.variantRows = [
      {
        variant_id: '1142603968',
        variant_title: '15ml',
        sale_price: 170000,
        original_price: null,
        available: true,
        inventory_quantity: 4,
      },
      {
        variant_id: '1145423824',
        variant_title: '50ml',
        sale_price: 354000,
        original_price: 395000,
        available: true,
        inventory_quantity: 68,
      },
    ];

    const outcome = await repository.upsertProduct(
      product([
        variant('15131', '15ml', 170000, 4),
        variant('15132', '50ml', 350000, 60),
        variant('15140', '100ml', 600000, 3),
      ]),
    );

    expect(outcome).toBe('updated');
    const writes = mockClient.queries.filter(({ sql }) => /^\s*(INSERT|UPDATE)/.test(sql));
    const updates = writes.filter(({ sql }) => sql.includes('UPDATE product_variants'));
    // 15ml không đổi gì thì không ghi; 50ml đổi giá, tồn kho.
    expect(updates.map(({ params }) => params[0])).toEqual(['1145423824']);
    expect(updates[0].params).toEqual(expect.arrayContaining([350000, 60]));
    const inserts = writes.filter(({ sql }) => sql.includes('INSERT INTO product_variants'));
    expect(inserts.map(({ params }) => params.slice(0, 3))).toEqual([['15140', 'SP002126', '100ml']]);
    const names = writes.find(({ sql }) => sql.includes('variant_names'));
    expect(names?.params).toEqual(['SP002126', '15ml | 50ml | 100ml']);
    expect(mockClient.queries.some(({ sql }) => sql === 'COMMIT')).toBe(true);
  });

  it('biến thể không còn bên cửa hàng: không xoá dòng, chỉ đánh dấu hết hàng', async () => {
    mockClient.variantRows = [
      {
        variant_id: '1',
        variant_title: '15ml',
        sale_price: 170000,
        original_price: null,
        available: true,
        inventory_quantity: 4,
      },
      {
        variant_id: '2',
        variant_title: 'Tester',
        sale_price: 0,
        original_price: null,
        available: true,
        inventory_quantity: 2,
      },
    ];

    await repository.upsertProduct(product([variant('15131', '15ml', 170000, 4)]));

    expect(mockClient.queries.some(({ sql }) => /DELETE/i.test(sql))).toBe(false);
    const soldOut = mockClient.queries.find(
      ({ sql }) => sql.includes('UPDATE product_variants') && sql.includes('available = false'),
    );
    expect(soldOut?.params).toEqual([['2']]);
  });

  it('không có gì đổi (sản phẩm lẫn biến thể): unchanged', async () => {
    mockClient.variantRows = [
      {
        variant_id: '1',
        variant_title: '15ml',
        sale_price: 170000,
        original_price: null,
        available: true,
        inventory_quantity: 4,
      },
    ];
    expect(await repository.upsertProduct(product([variant('15131', '15ml', 170000, 4)]))).toBe('unchanged');
  });
});
