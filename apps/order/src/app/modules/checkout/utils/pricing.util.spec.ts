import { calculateShipping, calculateTotal, isHcmProvince, priceLines, ShippingRules } from './pricing.util';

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

describe('isHcmProvince', () => {
  it.each(['TP. Hồ Chí Minh', 'Thành phố Hồ Chí Minh', 'ho chi minh', 'TP HCM', 'TPHCM', 'Hcm', 'Sài Gòn', 'SG'])(
    'nhận "%s" là TP. Hồ Chí Minh',
    (province) => expect(isHcmProvince(province)).toBe(true),
  );

  it.each(['Hà Nội', 'Đà Nẵng', 'Bình Dương', '', undefined, null, 'Sóc Trăng'])('không nhận "%s"', (province) =>
    expect(isHcmProvince(province)).toBe(false),
  );
});

describe('calculateShipping', () => {
  // 10:00 ngày 26/11/2026 giờ Việt Nam.
  const now = new Date('2026-11-26T03:00:00.000Z');
  // Cố ý khác giá trị khởi tạo của catalog: phí phải lấy từ cài đặt truyền vào, không từ hằng nào trong order.
  const rules: ShippingRules = {
    innerHcmFee: 25_000,
    nationwideFee: 45_000,
    freeShippingThreshold: 400_000,
    innerProvinces: ['Hồ Chí Minh'],
    innerDays: { min: 1, max: 2 },
    nationwideDays: { min: 3, max: 5 },
  };

  it('phí nội thành theo cài đặt trong TP. Hồ Chí Minh, giao 1–2 ngày', () => {
    const shipping = calculateShipping('TP. Hồ Chí Minh', 200_000, rules, now);

    expect(shipping).toMatchObject({
      zone: 'inner_hcm',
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
