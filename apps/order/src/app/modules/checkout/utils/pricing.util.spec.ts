import {
  calculateShipping,
  calculateTotal,
  effectiveUnitPrice,
  isInnerProvince,
  priceLines,
  ShippingRules,
} from './pricing.util';

/** Giá trị khởi tạo của catalog (settings-defaults.ts): đúng các chuỗi order từng viết cứng. */
const DEFAULT_INNER = ['Hồ Chí Minh', 'Sài Gòn', 'HCM', 'TPHCM', 'SG'];

const line = (overrides: Partial<Parameters<typeof priceLines>[0][number]> = {}) => ({
  productCode: 'SP000001',
  name: 'Son kem',
  image: null,
  quantity: 1,
  salePrice: 100_000,
  originalPrice: null,
  priceSnapshot: 100_000,
  ...overrides,
});

describe('priceLines', () => {
  it('tạm tính là tổng giá gốc, giảm giá sản phẩm là chênh lệch giá gốc và giá bán', () => {
    const result = priceLines([
      line({ quantity: 2, salePrice: 80_000, originalPrice: 100_000 }),
      line({ productCode: 'SP000002', quantity: 1, salePrice: 50_000, originalPrice: null }),
    ]);

    expect(result.subtotal).toBe(250_000);
    expect(result.itemDiscount).toBe(40_000);
    expect(result.merchandiseTotal).toBe(210_000);
    expect(result.items[0]).toMatchObject({
      productId: 'SP000001',
      unitPrice: 80_000,
      originalUnitPrice: 100_000,
      lineTotal: 160_000,
      lineOriginalTotal: 200_000,
      lineDiscount: 40_000,
    });
  });

  it('giá gốc thấp hơn giá bán thì coi giá gốc bằng giá bán, không sinh giảm giá âm', () => {
    const result = priceLines([line({ salePrice: 120_000, originalPrice: 100_000 })]);

    expect(result.items[0].originalUnitPrice).toBe(120_000);
    expect(result.itemDiscount).toBe(0);
    expect(result.subtotal).toBe(120_000);
  });

  it('đánh dấu dòng có giá bán khác giá lúc bỏ vào giỏ', () => {
    const result = priceLines([line({ salePrice: 90_000, priceSnapshot: 100_000 }), line({ productCode: 'SP000002' })]);

    expect(result.items.map((item) => item.priceChanged)).toEqual([true, false]);
  });
});

describe('priceLines với dòng flash sale', () => {
  it('đơn giá là giá flash, phần chênh với giá gốc tính vào giảm giá sản phẩm; không báo "giá đã đổi"', () => {
    const result = priceLines([
      line({
        quantity: 2,
        salePrice: 159_000,
        originalPrice: null,
        priceSnapshot: 159_000,
        flashSaleItemId: '12',
        flashPrice: 99_000,
      }),
      line({ productCode: 'SP000002', quantity: 1, salePrice: 50_000 }),
    ]);

    expect(result.items[0]).toMatchObject({
      unitPrice: 99_000,
      originalUnitPrice: 159_000,
      lineTotal: 198_000,
      lineDiscount: 120_000,
      priceChanged: false,
      flashSaleItemId: '12',
    });
    expect(result.items[1].flashSaleItemId).toBeUndefined();
    expect(result.subtotal).toBe(368_000);
    expect(result.itemDiscount).toBe(120_000);
    // Voucher và phí giao hàng tính trên tiền hàng sau giảm như mọi dòng khác (quy tắc 9).
    expect(result.merchandiseTotal).toBe(248_000);
  });
});

describe('effectiveUnitPrice (quy tắc 3, 4, 8)', () => {
  const NOW = new Date('2026-11-29T08:00:00.000Z');
  const flash = (overrides = {}) => ({
    itemId: '12',
    flashPrice: 99_000,
    remaining: 10,
    perOrderLimit: 2,
    endsAt: '2026-11-29T09:00:00.000Z',
    ...overrides,
  });
  const snapshot = (flashSale: ReturnType<typeof flash> | null | undefined) => ({ salePrice: 159_000, flashSale });

  it('còn suất, trong giới hạn: giá flash và khoá dòng flash', () => {
    expect(effectiveUnitPrice(snapshot(flash()), 2, NOW)).toEqual({
      unitPrice: 99_000,
      flashSaleItemId: '12',
      limitExceeded: false,
      perOrderLimit: 2,
    });
  });

  it('không có flash (null hoặc catalog cũ không gửi trường): giá thường', () => {
    expect(effectiveUnitPrice(snapshot(null), 1, NOW)).toEqual({
      unitPrice: 159_000,
      flashSaleItemId: null,
      limitExceeded: false,
      perOrderLimit: null,
    });
    expect(effectiveUnitPrice(snapshot(undefined), 1, NOW).unitPrice).toBe(159_000);
  });

  it('số lượng vượt giới hạn mỗi đơn: báo limitExceeded, không tự tính giá flash', () => {
    expect(effectiveUnitPrice(snapshot(flash()), 3, NOW)).toMatchObject({
      unitPrice: 159_000,
      flashSaleItemId: null,
      limitExceeded: true,
      perOrderLimit: 2,
    });
  });

  it('còn suất ít hơn số lượng: cả dòng tính giá thường (không chia nửa flash nửa thường)', () => {
    expect(effectiveUnitPrice(snapshot(flash({ remaining: 1 })), 2, NOW)).toMatchObject({
      unitPrice: 159_000,
      flashSaleItemId: null,
      limitExceeded: false,
    });
  });

  it('hết suất: giá thường, không xét giới hạn mỗi đơn', () => {
    expect(effectiveUnitPrice(snapshot(flash({ remaining: 0 })), 5, NOW)).toMatchObject({
      unitPrice: 159_000,
      limitExceeded: false,
    });
  });

  it('đã qua giờ kết thúc: giá thường ngay', () => {
    expect(effectiveUnitPrice(snapshot(flash({ endsAt: NOW.toISOString() })), 1, NOW).unitPrice).toBe(159_000);
  });

  it('giá flash không thấp hơn giá thường (quy tắc 8): giá thường', () => {
    expect(effectiveUnitPrice(snapshot(flash({ flashPrice: 159_000 })), 1, NOW).flashSaleItemId).toBeNull();
  });
});

describe('isInnerProvince', () => {
  // Hồi quy: với danh sách khởi tạo, kết quả trùng đúng luật isHcmProvince viết cứng trước đây.
  it.each(['TP. Hồ Chí Minh', 'Thành phố Hồ Chí Minh', 'ho chi minh', 'TP HCM', 'TPHCM', 'Hcm', 'Sài Gòn', 'SG'])(
    'danh sách khởi tạo nhận "%s" là nội thành',
    (province) => expect(isInnerProvince(province, DEFAULT_INNER)).toBe(true),
  );

  it.each(['Hà Nội', 'Đà Nẵng', 'Bình Dương', '', undefined, null, 'Sóc Trăng'])(
    'danh sách khởi tạo không nhận "%s"',
    (province) => expect(isInnerProvince(province, DEFAULT_INNER)).toBe(false),
  );

  it('mục nhiều từ: tên tỉnh đã bỏ khoảng trắng chứa mục; mục một từ: phải trùng nguyên một từ', () => {
    expect(isInnerProvince('Thành phố Hà Nội', ['Hà Nội'])).toBe(true);
    expect(isInnerProvince('TP.HaNoi', ['Hà Nội'])).toBe(true);
    expect(isInnerProvince('Hà Nội', ['HN'])).toBe(false);
    expect(isInnerProvince('TP HN', ['HN'])).toBe(true);
    // "sg" nằm trong một từ dài hơn thì không tính.
    expect(isInnerProvince('Sgon', ['SG'])).toBe(false);
  });

  it('đổi danh sách trong Cài đặt thì vùng nội thành đổi theo; danh sách rỗng hoặc mục rỗng không nhận tỉnh nào', () => {
    expect(isInnerProvince('Đà Nẵng', ['Đà Nẵng'])).toBe(true);
    expect(isInnerProvince('TP. Hồ Chí Minh', ['Đà Nẵng'])).toBe(false);
    expect(isInnerProvince('TP. Hồ Chí Minh', [])).toBe(false);
    expect(isInnerProvince('TP. Hồ Chí Minh', ['', ' - '])).toBe(false);
  });
});

describe('calculateShipping', () => {
  // 10:00 ngày 26/11/2026 giờ Việt Nam.
  const now = new Date('2026-11-26T03:00:00.000Z');
  // Cố ý khác giá trị khởi tạo của catalog: phí phải lấy từ cài đặt truyền vào, không từ hằng nào trong order.
  const rules: ShippingRules = {
    innerHcmFee: 25_000,
    nationwideFee: 45_000,
    freeShippingThreshold: 400_000,
    innerProvinces: DEFAULT_INNER,
    innerDays: { min: 1, max: 2 },
    nationwideDays: { min: 3, max: 5 },
  };

  it('phí nội thành theo cài đặt trong TP. Hồ Chí Minh, giao 1–2 ngày', () => {
    const shipping = calculateShipping('TP. Hồ Chí Minh', 200_000, rules, now);

    expect(shipping).toMatchObject({
      zone: 'inner_hcm',
      deliveryLabel: 'Giao hàng nội thành',
      fee: 25_000,
      feeBeforeDiscount: 25_000,
      freeShippingApplied: false,
      freeShippingThreshold: 400_000,
      estimatedDeliveryMinDays: 1,
      estimatedDeliveryMaxDays: 2,
      estimatedDeliveryDate: '2026-11-28',
      estimatedDeliveryWindow: { from: '2026-11-27', to: '2026-11-28' },
    });
  });

  it('phí toàn quốc theo cài đặt ở nơi khác và khi chưa biết tỉnh, giao 3–5 ngày', () => {
    expect(calculateShipping('Hà Nội', 200_000, rules, now)).toMatchObject({
      zone: 'nationwide',
      deliveryLabel: 'Giao hàng toàn quốc',
      fee: 45_000,
      estimatedDeliveryMaxDays: 5,
    });
    expect(calculateShipping(undefined, 200_000, rules, now)).toMatchObject({ zone: 'nationwide', fee: 45_000 });
  });

  it('miễn phí khi tiền hàng đạt ngưỡng của cài đặt, vẫn cho biết phí gốc', () => {
    expect(calculateShipping('Hà Nội', 400_000, rules, now)).toMatchObject({
      fee: 0,
      feeBeforeDiscount: 45_000,
      freeShippingApplied: true,
    });
    expect(calculateShipping('Hà Nội', 399_999, rules, now)).toMatchObject({ fee: 45_000, freeShippingApplied: false });
  });

  it('đổi cài đặt thì kết quả đổi theo', () => {
    const changed: ShippingRules = {
      ...rules,
      innerHcmFee: 0,
      nationwideFee: 60_000,
      freeShippingThreshold: 1_000_000,
    };
    expect(calculateShipping('Hà Nội', 400_000, changed, now)).toMatchObject({
      fee: 60_000,
      freeShippingApplied: false,
    });
    expect(calculateShipping('TP HCM', 100_000, changed, now)).toMatchObject({ fee: 0, feeBeforeDiscount: 0 });
  });

  it('số ngày giao và tỉnh nội thành lấy từ cài đặt, không từ hằng nào trong order', () => {
    const changed: ShippingRules = {
      ...rules,
      innerProvinces: ['Đà Nẵng'],
      innerDays: { min: 0, max: 1 },
      nationwideDays: { min: 4, max: 7 },
    };

    expect(calculateShipping('TP. Đà Nẵng', 100_000, changed, now)).toMatchObject({
      zone: 'inner_hcm',
      fee: 25_000,
      estimatedDeliveryMinDays: 0,
      estimatedDeliveryMaxDays: 1,
      estimatedDeliveryWindow: { from: '2026-11-26', to: '2026-11-27' },
    });
    expect(calculateShipping('TP. Hồ Chí Minh', 100_000, changed, now)).toMatchObject({
      zone: 'nationwide',
      fee: 45_000,
      estimatedDeliveryMinDays: 4,
      estimatedDeliveryMaxDays: 7,
      estimatedDeliveryText: 'Dự kiến giao từ 30/11 đến 03/12',
    });
  });

  it('nhãn không ghi tên thành phố nào', () => {
    expect(calculateShipping('TP. Hồ Chí Minh', 100_000, rules, now).deliveryLabel).not.toMatch(/Hồ Chí Minh|HCM/);
  });

  it('ngày giao tính theo giờ Việt Nam, không theo UTC', () => {
    // 23:30 ngày 26/11 giờ UTC đã là 06:30 ngày 27/11 ở Việt Nam.
    const shipping = calculateShipping('Hà Nội', 100_000, rules, new Date('2026-11-26T23:30:00.000Z'));

    expect(shipping.estimatedDeliveryWindow).toEqual({ from: '2026-11-30', to: '2026-12-02' });
  });
});

describe('calculateTotal', () => {
  it('tiền hàng + phí giao hàng − voucher', () => {
    expect(calculateTotal(210_000, 25_000, 20_000)).toBe(215_000);
  });

  it('không nhỏ hơn 0', () => {
    expect(calculateTotal(10_000, 0, 50_000)).toBe(0);
  });
});
