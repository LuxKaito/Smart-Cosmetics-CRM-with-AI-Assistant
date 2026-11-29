import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_METHOD_LABELS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { OrderEvent, ProductUpsertedEvent } from '@common/interfaces/queue/events.interface';
import {
  CHATBOT_ORDER_STATUS,
  CHATBOT_STATUS_COMPLETED,
  defaultTierOf,
  isAllowedCode,
  mergeOrderItems,
  normalizeBaseUrl,
  orderDateOf,
  parseCodeFilter,
  paymentStatusOf,
  productUrlOf,
  shouldApplyStatus,
  tierOf,
  toChatbotCustomer,
  toChatbotOrder,
  toChatbotProduct,
} from './chatbot-mapping.util';

const order = (overrides: Partial<OrderEvent> = {}): OrderEvent => ({
  orderCode: 'DH001430',
  customerCode: 'KH0401',
  customerName: 'Trần Thị Ánh Nguyệt',
  customerEmail: 'nguyet@example.com',
  status: ORDER_STATUS.PENDING_CONFIRMATION,
  paymentMethod: PAYMENT_METHOD.COD,
  paymentStatus: PAYMENT_STATUS.UNPAID,
  refundRequired: false,
  items: [
    { productCode: 'SP000001', name: 'Phấn Bắt Sáng', quantity: 2, unitPrice: 245000, lineTotal: 490000 },
    { productCode: 'SP000002', name: 'Son Dưỡng', quantity: 1, unitPrice: 99000, lineTotal: 99000 },
  ],
  subtotal: 589000,
  discount: 50000,
  shippingFee: 30000,
  totalAmount: 569000,
  voucherCode: 'CHAO50',
  shippingAddress: '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
  createdAt: '2026-11-26T17:30:00.000Z',
  ...overrides,
});

describe('bảng ánh xạ trạng thái đơn sang giá trị của chatbot', () => {
  it('bốn trạng thái có trong dữ liệu gốc của chatbot giữ đúng chữ, kể cả dấu', () => {
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.DELIVERED]).toBe('Hoàn thành');
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.SHIPPING]).toBe('Đang giao');
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.CANCELLED]).toBe('Đã huỷ');
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.RETURNED]).toBe('Đã trả hàng');
  });

  it('trạng thái mới của hệ thống có nhãn tiếng Việt riêng để chatbot đọc cho khách', () => {
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.PENDING_PAYMENT]).toBe('Chờ thanh toán');
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.PENDING_CONFIRMATION]).toBe('Chờ xác nhận');
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.CONFIRMED]).toBe('Đã xác nhận');
  });

  it('trạng thái nội bộ của saga không được ghi sang chatbot', () => {
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.INITIALIZING]).toBeNull();
    expect(CHATBOT_ORDER_STATUS[ORDER_STATUS.ABORTED]).toBeNull();
  });

  it('mọi trạng thái của hệ thống đều có trong bảng', () => {
    expect(Object.keys(CHATBOT_ORDER_STATUS).sort()).toEqual(Object.values(ORDER_STATUS).sort());
  });

  it('chỉ DELIVERED ánh xạ sang "Hoàn thành": chatbot tính lịch sử mua và hạng thành viên từ đúng giá trị này', () => {
    const completed = Object.entries(CHATBOT_ORDER_STATUS).filter(([, label]) => label === CHATBOT_STATUS_COMPLETED);
    expect(completed).toEqual([[ORDER_STATUS.DELIVERED, 'Hoàn thành']]);
  });
});

describe('shouldApplyStatus', () => {
  it('đơn chưa có bên chatbot thì luôn ghi', () => {
    expect(shouldApplyStatus(null, 'Chờ xác nhận')).toBe(true);
  });

  it('cho đi tiến theo vòng đời đơn', () => {
    expect(shouldApplyStatus('Chờ thanh toán', 'Chờ xác nhận')).toBe(true);
    expect(shouldApplyStatus('Chờ xác nhận', 'Đã xác nhận')).toBe(true);
    expect(shouldApplyStatus('Đã xác nhận', 'Đang giao')).toBe(true);
    expect(shouldApplyStatus('Đang giao', 'Hoàn thành')).toBe(true);
    expect(shouldApplyStatus('Đang giao', 'Đã huỷ')).toBe(true);
    expect(shouldApplyStatus('Hoàn thành', 'Đã trả hàng')).toBe(true);
  });

  it('sự kiện cũ hơn (tới trễ hoặc bị phát lại) không kéo đơn lùi lại', () => {
    expect(shouldApplyStatus('Đang giao', 'Chờ xác nhận')).toBe(false);
    expect(shouldApplyStatus('Hoàn thành', 'Đang giao')).toBe(false);
    expect(shouldApplyStatus('Đã huỷ', 'Chờ thanh toán')).toBe(false);
    expect(shouldApplyStatus('Đã huỷ', 'Hoàn thành')).toBe(false);
    expect(shouldApplyStatus('Đã trả hàng', 'Hoàn thành')).toBe(false);
  });

  it('cùng trạng thái (xử lý lặp lại) thì không cần ghi', () => {
    expect(shouldApplyStatus('Đang giao', 'Đang giao')).toBe(false);
  });

  it('giá trị lạ đang nằm trong bảng của chatbot được coi là thấp nhất', () => {
    expect(shouldApplyStatus('Đang xử lý', 'Đang giao')).toBe(true);
  });
});

describe('orderDateOf', () => {
  it('lấy ngày theo giờ Việt Nam: 17:30 UTC là 00:30 hôm sau', () => {
    expect(orderDateOf('2026-11-26T17:30:00.000Z')).toBe('2026-11-27');
    expect(orderDateOf('2026-11-26T16:59:59.000Z')).toBe('2026-11-26');
    expect(orderDateOf('2026-12-31T20:00:00.000Z')).toBe('2027-01-01');
  });

  it('trả null khi ngày sai dạng', () => {
    expect(orderDateOf('hôm qua')).toBeNull();
  });
});

describe('mergeOrderItems', () => {
  it('giữ nguyên các dòng khác mã sản phẩm', () => {
    expect(mergeOrderItems(order().items)).toEqual([
      { product_id: 'SP000001', product_name: 'Phấn Bắt Sáng', quantity: 2, unit_price: 245000, line_total: 490000 },
      { product_id: 'SP000002', product_name: 'Son Dưỡng', quantity: 1, unit_price: 99000, line_total: 99000 },
    ]);
  });

  it('gộp các biến thể cùng mã sản phẩm thành một dòng (chatbot ràng buộc mỗi đơn một dòng cho mỗi mã SP)', () => {
    const merged = mergeOrderItems([
      { productCode: 'SP000010', name: 'Son Lì - Đỏ', quantity: 1, unitPrice: 200000, lineTotal: 200000 },
      { productCode: 'SP000010', name: 'Son Lì - Hồng', quantity: 2, unitPrice: 230000, lineTotal: 460000 },
    ]);
    expect(merged).toEqual([
      { product_id: 'SP000010', product_name: 'Son Lì - Đỏ', quantity: 3, unit_price: 220000, line_total: 660000 },
    ]);
  });

  it('bỏ dòng thiếu mã hoặc số lượng không dương', () => {
    const merged = mergeOrderItems([
      { productCode: '', name: 'x', quantity: 1, unitPrice: 1, lineTotal: 1 },
      { productCode: 'SP000011', name: 'y', quantity: 0, unitPrice: 1, lineTotal: 0 },
    ]);
    expect(merged).toEqual([]);
  });
});

describe('toChatbotOrder', () => {
  it('đổi một sự kiện đơn hàng sang dòng của bảng orders', () => {
    expect(toChatbotOrder(order(), 'Website')).toEqual({
      order_id: 'DH001430',
      customer_id: 'KH0401',
      customer_name: 'Trần Thị Ánh Nguyệt',
      order_date: '2026-11-27',
      status: 'Chờ xác nhận',
      channel: 'Website',
      payment_method: 'COD',
      payment_status: 'UNPAID',
      refund_required: false,
      shipping_address: '12 Lê Lợi, Quận 1, TP. Hồ Chí Minh',
      item_count: 3,
      subtotal: 589000,
      voucher_code: 'CHAO50',
      discount: 50000,
      shipping_fee: 30000,
      total: 569000,
      items: [
        { product_id: 'SP000001', product_name: 'Phấn Bắt Sáng', quantity: 2, unit_price: 245000, line_total: 490000 },
        { product_id: 'SP000002', product_name: 'Son Dưỡng', quantity: 1, unit_price: 99000, line_total: 99000 },
      ],
    });
  });

  it('phương thức thanh toán dùng đúng tên trong PAYMENT_METHOD_LABELS', () => {
    for (const method of Object.values(PAYMENT_METHOD)) {
      expect(toChatbotOrder(order({ paymentMethod: method }), 'Website')?.payment_method).toBe(
        PAYMENT_METHOD_LABELS[method],
      );
    }
    expect(toChatbotOrder(order({ paymentMethod: PAYMENT_METHOD.SEPAY }), 'Website')?.payment_method).toBe(
      'Chuyển khoản',
    );
  });

  it('mang trạng thái thanh toán và cờ hoàn tiền của sự kiện; giá trị lạ hoặc thiếu thì null / false', () => {
    const paid = toChatbotOrder(order({ paymentStatus: PAYMENT_STATUS.PAID }), 'Website');
    expect(paid).toMatchObject({ payment_status: 'PAID', refund_required: false });
    const refund = toChatbotOrder(
      order({ status: ORDER_STATUS.CANCELLED, paymentStatus: PAYMENT_STATUS.CANCELLED, refundRequired: true }),
      'Website',
    );
    expect(refund).toMatchObject({ status: 'Đã huỷ', payment_status: 'CANCELLED', refund_required: true });
    const odd = toChatbotOrder(
      { ...order(), paymentStatus: 'REFUNDED' as PAYMENT_STATUS, refundRequired: undefined as unknown as boolean },
      'Website',
    );
    expect(odd).toMatchObject({ payment_status: null, refund_required: false });
    for (const status of Object.values(PAYMENT_STATUS)) expect(paymentStatusOf(status)).toBe(status);
  });

  it('trả null với trạng thái nội bộ, mã đơn hoặc mã khách sai dạng, ngày sai', () => {
    expect(toChatbotOrder(order({ status: ORDER_STATUS.INITIALIZING }), 'Website')).toBeNull();
    expect(toChatbotOrder(order({ status: ORDER_STATUS.ABORTED }), 'Website')).toBeNull();
    expect(toChatbotOrder(order({ orderCode: 'ORDER-1' }), 'Website')).toBeNull();
    expect(toChatbotOrder(order({ customerCode: 'guest:abc' }), 'Website')).toBeNull();
    expect(toChatbotOrder(order({ createdAt: 'x' }), 'Website')).toBeNull();
  });

  it('không có voucher thì ghi null, số tiền âm hoặc lẻ được làm sạch', () => {
    const row = toChatbotOrder(order({ voucherCode: null, discount: -5, shippingFee: 29999.6 }), 'Website');
    expect(row).toMatchObject({ voucher_code: null, discount: 0, shipping_fee: 30000 });
  });
});

describe('toChatbotCustomer', () => {
  it('đổi sự kiện đăng ký hoặc cập nhật khách sang dòng của bảng customers', () => {
    expect(
      toChatbotCustomer({
        customerCode: 'KH0401',
        name: '  Trần Thị Ánh Nguyệt ',
        email: ' Nguyet@Example.com ',
        phone: ' 0901234567 ',
      }),
    ).toEqual({
      customer_id: 'KH0401',
      full_name: 'Trần Thị Ánh Nguyệt',
      email: 'nguyet@example.com',
      phone: '0901234567',
    });
  });

  it('chuỗi rỗng thành null để không đụng ràng buộc duy nhất của phone và email', () => {
    expect(toChatbotCustomer({ customerCode: 'KH0401', name: 'An', email: '', phone: null })).toMatchObject({
      email: null,
      phone: null,
    });
  });

  it('tài khoản quản trị, nhân viên (không có mã khách) và mã sai dạng không được ghi', () => {
    expect(toChatbotCustomer({ customerCode: null, name: 'Quản trị', email: 'a@b.c', phone: null })).toBeNull();
    expect(toChatbotCustomer({ customerCode: 'guest:1', name: 'x', email: 'a@b.c', phone: null })).toBeNull();
    expect(toChatbotCustomer({ customerCode: 'KH0401', name: ' ', email: 'a@b.c', phone: null })).toBeNull();
  });
});

describe('toChatbotProduct', () => {
  const event: ProductUpsertedEvent = {
    code: 'SP002289',
    name: ' Serum Cấp Ẩm Mới ',
    nameEn: null,
    brand: 'LuxBerry',
    origin: 'Việt Nam',
    categoryGroup: 'Chăm Sóc Da Mặt',
    category: 'Serum / Tinh Chất',
    skinType: 'Da khô, Da nhạy cảm',
    salePrice: 349000.4,
    originalPrice: null,
    stockQuantity: 12,
    soldCount: 0,
    isActive: true,
    imageUrl: null,
  };

  const FRONTEND = 'http://localhost:3000';

  it('đổi sự kiện sản phẩm sang dòng của bảng products', () => {
    expect(toChatbotProduct(event, FRONTEND)).toEqual({
      product_id: 'SP002289',
      product_name_vn: 'Serum Cấp Ẩm Mới',
      product_name_en: null,
      brand: 'LuxBerry',
      origin: 'Việt Nam',
      category_group: 'Chăm Sóc Da Mặt',
      category: 'Serum / Tinh Chất',
      skin_type: 'Da khô, Da nhạy cảm',
      sale_price: 349000,
      original_price: null,
      stock_quantity: 12,
      sold_count: 0,
      is_active: true,
      image_url: null,
      product_url: 'http://localhost:3000/products/SP002289',
      description: null,
      usage_instructions: null,
      benefits: null,
      highlights: null,
    });
  });

  it('mang các biến thể (giá, giá gốc, còn hàng của riêng từng biến thể) cho bảng product_variants có sẵn của chatbot', () => {
    const row = toChatbotProduct(
      {
        ...event,
        variants: [
          {
            variantId: '15131',
            title: '15ml',
            sku: 'A',
            salePrice: 170000,
            originalPrice: 210000,
            stockQuantity: 4,
            available: true,
          },
          {
            variantId: '15132',
            title: 'Xanh / 50ml',
            sku: null,
            salePrice: 354000,
            originalPrice: null,
            stockQuantity: 0,
            available: false,
          },
        ],
      },
      FRONTEND,
    );
    expect(row?.variants).toEqual([
      {
        variant_id: '15131',
        variant_title: '15ml',
        option1: '15ml',
        option2: null,
        option3: null,
        sku: 'A',
        sale_price: 170000,
        original_price: 210000,
        available: true,
        inventory_quantity: 4,
      },
      {
        variant_id: '15132',
        variant_title: 'Xanh / 50ml',
        option1: 'Xanh',
        option2: '50ml',
        option3: null,
        sku: null,
        sale_price: 354000,
        original_price: null,
        available: false,
        inventory_quantity: 0,
      },
    ]);
    // Bên phát cũ không gửi biến thể: không đụng tới dữ liệu biến thể của chatbot.
    expect(toChatbotProduct(event, FRONTEND)).not.toHaveProperty('variants');
  });

  it('biến thể không bán (hàng tặng còn 55 trong kho): available false, inventory_quantity 0 để chatbot không báo "còn hàng"', () => {
    const row = toChatbotProduct(
      {
        ...event,
        variants: [
          {
            variantId: '11762',
            title: '1 Túi (HÀNG TẶNG KHÔNG BÁN)',
            sku: null,
            salePrice: 1,
            originalPrice: null,
            stockQuantity: 55,
            available: false,
          },
        ],
      },
      FRONTEND,
    );
    expect(row?.variants?.[0]).toMatchObject({ variant_id: '11762', available: false, inventory_quantity: 0 });
  });

  it('chép chữ mô tả sang cột cùng tên của chatbot (mô tả ngắn -> highlights); thiếu hoặc rỗng thì null (giữ nguyên)', () => {
    expect(
      toChatbotProduct(
        {
          ...event,
          description: ' Dòng 1\nDòng 2 ',
          usageInstructions: 'Thoa đều',
          benefits: 'Cấp ẩm',
          shortDescription: 'Nổi bật',
        },
        FRONTEND,
      ),
    ).toMatchObject({
      description: 'Dòng 1\nDòng 2',
      usage_instructions: 'Thoa đều',
      benefits: 'Cấp ẩm',
      highlights: 'Nổi bật',
    });
    expect(toChatbotProduct({ ...event, description: '  ', benefits: null }, FRONTEND)).toMatchObject({
      description: null,
      benefits: null,
    });
  });

  it('link sản phẩm luôn là trang của cửa hàng, bỏ dấu / cuối của FRONTEND_URL', () => {
    expect(toChatbotProduct(event, 'https://luxberry.vn/')?.product_url).toBe('https://luxberry.vn/products/SP002289');
    expect(productUrlOf(' http://localhost:3000// ', 'SP000001')).toBe('http://localhost:3000/products/SP000001');
    expect(normalizeBaseUrl('http://localhost:3000')).toBe('http://localhost:3000');
  });

  it('sự kiện có slug thì link là /products/{slug}; slug thiếu hoặc sai dạng thì dùng mã SP như cũ', () => {
    expect(toChatbotProduct({ ...event, slug: 'serum-cap-am-moi' }, FRONTEND)?.product_url).toBe(
      'http://localhost:3000/products/serum-cap-am-moi',
    );
    expect(productUrlOf(FRONTEND, 'SP000001', 'son-kem-2')).toBe('http://localhost:3000/products/son-kem-2');
    expect(productUrlOf(FRONTEND, 'SP000001', '')).toBe('http://localhost:3000/products/SP000001');
    expect(productUrlOf(FRONTEND, 'SP000001', 'Son Kem/../x')).toBe('http://localhost:3000/products/SP000001');
    expect(productUrlOf(FRONTEND, 'SP000001', null)).toBe('http://localhost:3000/products/SP000001');
  });

  it('tồn kho và số đã bán không bao giờ âm; mã hoặc tên sai thì bỏ', () => {
    expect(toChatbotProduct({ ...event, stockQuantity: -3, soldCount: -1 }, FRONTEND)).toMatchObject({
      stock_quantity: 0,
      sold_count: 0,
    });
    expect(toChatbotProduct({ ...event, code: 'P1' }, FRONTEND)).toBeNull();
    expect(toChatbotProduct({ ...event, name: '' }, FRONTEND)).toBeNull();
  });

  it('cây danh mục cửa hàng chép nguyên sang category_level_1..4; sự kiện cũ không mang thì để undefined (giữ nguyên)', () => {
    const levels = ['Sức Khỏe - Làm Đẹp', 'Chăm Sóc Da Mặt', 'Mặt Nạ', 'Mặt Nạ Đất Sét'];
    expect(toChatbotProduct({ ...event, categoryLevels: levels }, FRONTEND)?.category_levels).toEqual(levels);
    expect(toChatbotProduct({ ...event, categoryLevels: ['Nước Hoa', ' '] }, FRONTEND)?.category_levels).toEqual([
      'Nước Hoa',
      null,
      null,
      null,
    ]);
    expect(toChatbotProduct({ ...event, categoryLevels: undefined }, FRONTEND)?.category_levels).toBeUndefined();
  });
});

describe('tierOf', () => {
  // Giá trị khởi tạo của catalog (settings-defaults.ts), cố ý xếp lộn xộn: thứ tự trong cài đặt không quyết định hạng.
  const tiers = [
    { name: 'Bạc', minSpent: 2_000_000 },
    { name: 'Thành viên', minSpent: 0 },
    { name: 'Kim cương', minSpent: 15_000_000 },
    { name: 'Vàng', minSpent: 6_000_000 },
  ];

  it('chọn hạng có mức chi cao nhất mà khách đạt, theo loyalty.tiers của cài đặt', () => {
    expect(tierOf(0, tiers)).toBe('Thành viên');
    expect(tierOf(1_999_999, tiers)).toBe('Thành viên');
    expect(tierOf(2_000_000, tiers)).toBe('Bạc');
    expect(tierOf(5_999_999, tiers)).toBe('Bạc');
    expect(tierOf(6_000_000, tiers)).toBe('Vàng');
    expect(tierOf(15_000_000, tiers)).toBe('Kim cương');
  });

  it('admin đổi ngưỡng / tên hạng thì kết quả đổi theo', () => {
    const changed = [
      { name: 'Thường', minSpent: 0 },
      { name: 'VIP', minSpent: 1_000_000 },
    ];
    expect(tierOf(999_999, changed)).toBe('Thường');
    expect(tierOf(1_000_000, changed)).toBe('VIP');
    expect(tierOf(20_000_000, changed)).toBe('VIP');
  });

  it('chưa từng đọc được cài đặt (null, rỗng): null, không đoán hạng', () => {
    expect(tierOf(20_000_000, null)).toBeNull();
    expect(tierOf(20_000_000, [])).toBeNull();
    expect(defaultTierOf(null)).toBeNull();
  });

  it('cài đặt không có hạng 0đ: khách chưa đạt hạng nào thì null', () => {
    expect(tierOf(100, [{ name: 'Bạc', minSpent: 2_000_000 }])).toBeNull();
  });

  it('hạng của khách mới là hạng có mức chi 0', () => {
    expect(defaultTierOf(tiers)).toBe('Thành viên');
  });
});

describe('bộ lọc mã (chế độ chạy thử)', () => {
  it('không cấu hình thì nhận mọi mã', () => {
    expect(isAllowedCode(parseCodeFilter(''), 'KH0001')).toBe(true);
    expect(isAllowedCode(parseCodeFilter(undefined), 'DH000001')).toBe(true);
  });

  it('có cấu hình thì chỉ nhận mã bắt đầu bằng một trong các tiền tố', () => {
    const filter = parseCodeFilter(' KH999, DH9999 ,SP9999');
    expect(isAllowedCode(filter, 'KH9990')).toBe(true);
    expect(isAllowedCode(filter, 'DH999990')).toBe(true);
    expect(isAllowedCode(filter, 'KH0001')).toBe(false);
    expect(isAllowedCode(filter, 'DH001430')).toBe(false);
    expect(isAllowedCode(filter, '')).toBe(false);
  });
});
