import { PricedLine } from '../../checkout/utils/pricing.util';
import { toOrderItemRows, toStockItems } from './order-lines.util';

const line = (overrides: Partial<PricedLine> = {}): PricedLine => ({
  productId: 'SP002126',
  variantId: '15132',
  variantTitle: '50ml',
  variantLabel: 'Dung tích',
  name: 'Sữa chống nắng bí đao',
  image: 'v50.jpg',
  quantity: 2,
  unitPrice: 354_000,
  originalUnitPrice: 395_000,
  lineTotal: 708_000,
  lineOriginalTotal: 790_000,
  lineDiscount: 82_000,
  priceSnapshot: 354_000,
  priceChanged: false,
  ...overrides,
});

describe('toOrderItemRows', () => {
  it('dòng đơn mang variant_id, tên biến thể và nhãn phân loại lúc đặt, giá của biến thể', () => {
    expect(
      toOrderItemRows('41', [
        line(),
        line({ variantId: null, variantTitle: null, variantLabel: null, flashSaleItemId: '30' }),
      ]),
    ).toEqual([
      {
        orderId: '41',
        productCode: 'SP002126',
        variantId: '15132',
        variantTitle: '50ml',
        variantLabel: 'Dung tích',
        nameSnapshot: 'Sữa chống nắng bí đao',
        imageSnapshot: 'v50.jpg',
        quantity: 2,
        unitPrice: 354_000,
        originalUnitPrice: 395_000,
        lineTotal: 708_000,
        flashSaleItemId: null,
      },
      expect.objectContaining({ variantId: null, variantTitle: null, variantLabel: null, flashSaleItemId: '30' }),
    ]);
  });
});

describe('toStockItems', () => {
  it('hàng cần giữ ở catalog mang variantId (và khoá dòng flash khi hưởng giá flash)', () => {
    expect(toStockItems([line(), line({ variantId: '15131', quantity: 1, flashSaleItemId: '30' })])).toEqual([
      { productCode: 'SP002126', variantId: '15132', quantity: 2 },
      { productCode: 'SP002126', variantId: '15131', quantity: 1, flashSaleItemId: '30' },
    ]);
  });

  it('sản phẩm không có biến thể (dữ liệu cũ): dòng giữ hàng theo sản phẩm như trước', () => {
    expect(toStockItems([line({ variantId: null })])).toEqual([{ productCode: 'SP002126', quantity: 2 }]);
  });
});
