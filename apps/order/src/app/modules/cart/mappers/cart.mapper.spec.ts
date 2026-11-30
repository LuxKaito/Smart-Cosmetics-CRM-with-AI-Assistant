import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CartItem } from '../entities/cart-item.entity';
import { CART_STATUS, Cart } from '../entities/cart.entity';
import { toCartDto } from './cart.mapper';

const item = (overrides: Partial<CartItem> = {}): CartItem =>
  ({
    productCode: 'SP000001',
    quantity: 2,
    priceSnapshot: 100_000,
    nameSnapshot: 'Tên lúc bỏ vào giỏ',
    imageSnapshot: 'old.jpg',
    ...overrides,
  }) as CartItem;

const cart = (items: CartItem[]): Cart =>
  ({
    id: '7',
    status: CART_STATUS.ACTIVE,
    expiresAt: null,
    cartTokenHash: 'hash-bi-mat',
    customerCode: null,
    items,
  }) as Cart;

const product = (overrides: Partial<ProductSnapshotTcpResponse> = {}): ProductSnapshotTcpResponse => ({
  code: 'SP000001',
  slug: 'ten-hien-tai',
  name: 'Tên hiện tại',
  brand: 'BOM',
  imageUrl: 'new.jpg',
  salePrice: 90_000,
  originalPrice: 120_000,
  stockQuantity: 5,
  isActive: true,
  ...overrides,
});

describe('toCartDto', () => {
  it('khách chưa có giỏ: trả giỏ rỗng', () => {
    expect(toCartDto(null, new Map())).toEqual({ _id: null, status: 'active', expiresAt: null, items: [] });
  });

  it('lấy giá, tên, ảnh, tồn kho hiện tại từ catalog', () => {
    const dto = toCartDto(cart([item()]), new Map([['SP000001', product()]]));

    expect(dto.items[0]).toEqual({
      productId: {
        _id: 'SP000001',
        slug: 'ten-hien-tai',
        name: 'Tên hiện tại',
        brand: 'BOM',
        price: 90_000,
        sale_price: 90_000,
        original_price: 120_000,
        images: ['new.jpg'],
        image_url: 'new.jpg',
        stock: 5,
        isActive: true,
      },
      quantity: 2,
      priceSnapshot: 90_000,
      productNameSnapshot: 'Tên hiện tại',
      imageSnapshot: 'new.jpg',
      selectedVariant: null,
      flash_sale: false,
      flash_sale_limit: null,
    });
  });

  it('không trả băm của cart_token', () => {
    expect(JSON.stringify(toCartDto(cart([item()]), new Map()))).not.toContain('hash-bi-mat');
  });

  it('sản phẩm ngừng bán hoặc không còn trong catalog: tồn kho 0, isActive false', () => {
    const inactive = toCartDto(cart([item()]), new Map([['SP000001', product({ isActive: false })]]));
    const removed = toCartDto(cart([item()]), new Map());

    expect(inactive.items[0].productId).toMatchObject({ stock: 0, isActive: false });
    expect(removed.items[0].productId).toMatchObject({ stock: 0, isActive: false, name: 'Tên lúc bỏ vào giỏ' });
  });

  it('catalog không trả lời: dùng số liệu đã chụp và không báo hết hàng', () => {
    const dto = toCartDto(cart([item()]), null);

    expect(dto.items[0]).toMatchObject({
      priceSnapshot: 100_000,
      productNameSnapshot: 'Tên lúc bỏ vào giỏ',
      productId: { stock: 2, isActive: true, sale_price: 100_000 },
    });
  });

  describe('flash sale (cùng hàm giá với thanh toán)', () => {
    const flashSale = (overrides = {}) => ({
      itemId: '12',
      flashPrice: 60_000,
      remaining: 10,
      perOrderLimit: 2,
      endsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      ...overrides,
    });

    it('dòng hưởng giá flash: giá là giá flash, giá gạch là giá gốc, gắn cờ flash_sale', () => {
      const dto = toCartDto(cart([item()]), new Map([['SP000001', product({ flashSale: flashSale() })]]));

      expect(dto.items[0]).toMatchObject({
        priceSnapshot: 60_000,
        productId: { price: 60_000, sale_price: 60_000, original_price: 120_000 },
        flash_sale: true,
        flash_sale_limit: 2,
      });
    });

    it('không có giá gốc: giá gạch là giá thường', () => {
      const dto = toCartDto(
        cart([item()]),
        new Map([['SP000001', product({ originalPrice: null, flashSale: flashSale() })]]),
      );

      expect(dto.items[0].productId).toMatchObject({ sale_price: 60_000, original_price: 90_000 });
    });

    it('vượt giới hạn mỗi đơn: giỏ vẫn xem được, hiện giá thường, flash_sale false, báo giới hạn', () => {
      const dto = toCartDto(
        cart([item({ quantity: 3 })]),
        new Map([['SP000001', product({ flashSale: flashSale() })]]),
      );

      expect(dto.items[0]).toMatchObject({ priceSnapshot: 90_000, flash_sale: false, flash_sale_limit: 2 });
    });
  });

  describe('biến thể (đơn vị bán)', () => {
    const variants = (flash50 = false) => [
      {
        variantId: '15131',
        title: '15ml',
        sku: null,
        salePrice: 170_000,
        originalPrice: 210_000,
        stockQuantity: 4,
        imageUrl: null,
        flashSale: null,
      },
      {
        variantId: '15132',
        title: '50ml',
        sku: null,
        salePrice: 354_000,
        originalPrice: 395_000,
        stockQuantity: 68,
        imageUrl: 'v50.jpg',
        flashSale: flash50
          ? {
              itemId: '30',
              flashPrice: 300_000,
              remaining: 5,
              perOrderLimit: 2,
              endsAt: new Date(Date.now() + 3_600_000).toISOString(),
            }
          : null,
      },
    ];
    const cocoon = (flash50 = false) =>
      product({
        code: 'SP002126',
        salePrice: 170_000,
        originalPrice: 210_000,
        variantLabel: 'Dung tích',
        defaultVariantId: '15131',
        variants: variants(flash50),
      });

    it('hai biến thể của cùng sản phẩm là hai dòng, mỗi dòng giá, tồn kho, ảnh, tên biến thể của riêng nó', () => {
      const dto = toCartDto(
        cart([
          item({ productCode: 'SP002126', variantId: '15132', quantity: 1 }),
          item({ productCode: 'SP002126', variantId: '15131', quantity: 1 }),
        ]),
        new Map([['SP002126', cocoon()]]),
      );

      expect(
        dto.items.map((line) => [
          line.selectedVariant,
          line.priceSnapshot,
          line.productId.stock,
          line.productId.original_price,
        ]),
      ).toEqual([
        [{ variant_id: '15132', variant_title: '50ml', variant_label: 'Dung tích' }, 354_000, 68, 395_000],
        [{ variant_id: '15131', variant_title: '15ml', variant_label: 'Dung tích' }, 170_000, 4, 210_000],
      ]);
      expect(dto.items[0].productId.image_url).toBe('v50.jpg');
    });

    it('dòng cũ chưa mang biến thể: hiểu là biến thể mặc định', () => {
      const dto = toCartDto(
        cart([item({ productCode: 'SP002126', variantId: null })]),
        new Map([['SP002126', cocoon()]]),
      );

      expect(dto.items[0]).toMatchObject({
        selectedVariant: { variant_id: '15131', variant_title: '15ml' },
        priceSnapshot: 170_000,
      });
    });

    it('flash gắn 50ml: chỉ dòng 50ml hưởng giá flash, dòng 15ml giá thường', () => {
      const dto = toCartDto(
        cart([
          item({ productCode: 'SP002126', variantId: '15132', quantity: 1 }),
          item({ productCode: 'SP002126', variantId: '15131', quantity: 1 }),
        ]),
        new Map([['SP002126', cocoon(true)]]),
      );

      expect(dto.items.map((line) => [line.priceSnapshot, line.flash_sale])).toEqual([
        [300_000, true],
        [170_000, false],
      ]);
    });

    it('biến thể đã bị xoá khỏi catalog: dòng hiện ngừng bán, giữ tên biến thể đã chụp', () => {
      const dto = toCartDto(
        cart([item({ productCode: 'SP002126', variantId: '999', variantTitleSnapshot: '100ml' })]),
        new Map([['SP002126', cocoon()]]),
      );

      expect(dto.items[0]).toMatchObject({
        selectedVariant: { variant_id: '999', variant_title: '100ml' },
        productId: { stock: 0, isActive: false },
      });
    });

    it('catalog không trả lời: dòng vẫn có tên biến thể đã chụp, nhãn phân loại null (hiện "Phân loại")', () => {
      const dto = toCartDto(
        cart([item({ productCode: 'SP002126', variantId: '15132', variantTitleSnapshot: '50ml' })]),
        null,
      );

      expect(dto.items[0].selectedVariant).toEqual({
        variant_id: '15132',
        variant_title: '50ml',
        variant_label: null,
      });
    });
  });
});
