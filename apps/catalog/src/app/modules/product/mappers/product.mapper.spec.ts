import { toProductResponse } from './product.mapper';
import { Product } from '../entities/product.entity';

const product = (over: Partial<Product> = {}): Product =>
  Object.assign(new Product(), {
    id: '10',
    code: 'SP000010',
    name: 'Phấn Bắt Sáng Cheeryep',
    nameEn: 'Pillow Gem Highlighting Powder',
    slug: 'phan-bat-sang-cheeryep',
    sku: null,
    brand: { name: 'Cheeryep' },
    salePrice: 245000,
    originalPrice: 350000,
    stockQuantity: 135,
    soldCount: 4,
    ratingAvg: 4.5,
    reviewCount: 2,
    volume: '6g',
    origin: 'Trung Quốc',
    benefits: 'Bắt sáng',
    shortDescription: 'Ngắn',
    description: 'Dài',
    ingredients: null,
    usageInstructions: 'Dùng cọ',
    isActive: true,
    skinTypes: [
      { id: 1, name: 'Da dầu/Hỗn hợp dầu' },
      { id: 2, name: 'Da nhạy cảm' },
    ],
    images: [
      { url: 'https://cdn/2.png', sortOrder: 1, isPrimary: false },
      { url: 'https://cdn/1.png', sortOrder: 0, isPrimary: true },
    ],
    ...over,
  });

const chain = ['Sức Khỏe - Làm Đẹp', 'Trang Điểm', 'Trang Điểm Mặt', 'Tạo Khối / Highlight'];

describe('toProductResponse', () => {
  it('dùng mã sản phẩm làm _id và trả tên trường như frontend đang đọc', () => {
    const dto = toProductResponse(product(), chain);

    expect(dto).toMatchObject({
      _id: 'SP000010',
      name: 'Phấn Bắt Sáng Cheeryep',
      product_name_en: 'Pillow Gem Highlighting Powder',
      brand: 'Cheeryep',
      sale_price: 245000,
      original_price: 350000,
      discount_percent: 30,
      stock: 135,
      soldCount: 4,
      rating: 4.5,
      review_count: 2,
      skin_type: 'Da dầu/Hỗn hợp dầu, Da nhạy cảm',
      usage_instructions: 'Dùng cọ',
      usageInstructions: 'Dùng cọ',
    });
  });

  it('trả nhãn phân loại; sản phẩm chưa chọn nhãn là null (frontend hiện "Phân loại")', () => {
    expect(toProductResponse(product({ variantLabel: 'Màu sắc' }), chain).variant_label).toBe('Màu sắc');
    expect(toProductResponse(product({ variantLabel: null }), chain).variant_label).toBeNull();
    expect(toProductResponse(product(), chain).variant_label).toBeNull();
  });

  it('xếp ảnh theo thứ tự và lấy ảnh chính làm image_url', () => {
    const dto = toProductResponse(product(), chain);

    expect(dto.images).toEqual(['https://cdn/1.png', 'https://cdn/2.png']);
    expect(dto.image_url).toBe('https://cdn/1.png');
  });

  it('điền các cấp danh mục: category là cấp 2, subcategory là cấp 3', () => {
    const dto = toProductResponse(product(), chain);

    expect(dto.categories).toEqual(chain);
    expect(dto.category_level_1).toBe('Sức Khỏe - Làm Đẹp');
    expect(dto.category).toBe('Trang Điểm');
    expect(dto.subcategory).toBe('Trang Điểm Mặt');
    expect(dto.category_level_4).toBe('Tạo Khối / Highlight');
  });

  it('không trả giá gốc và phần trăm giảm khi giá gốc không cao hơn giá bán', () => {
    const dto = toProductResponse(product({ originalPrice: 245000 }), []);

    expect(dto.original_price).toBeNull();
    expect(dto.discount_percent).toBe(0);
    expect(dto.category).toBeUndefined();
  });
});

describe('toProductResponse: mô tả HTML', () => {
  it('không trả descriptionHtml khi cột không được nạp (API danh sách, quản trị)', () => {
    expect(toProductResponse(product(), chain)).not.toHaveProperty('descriptionHtml');
  });

  it('trả descriptionHtml khi API chi tiết đã nạp cột, kể cả null, và giữ description chữ thường', () => {
    const html = '<h2>Công dụng</h2><p>Làm sạch</p><p><img src="https://cdn.hstatic.net/files/1/a.webp" alt="" /></p>';

    expect(toProductResponse(product({ descriptionHtml: html }), chain)).toMatchObject({
      descriptionHtml: html,
      description: 'Dài',
    });
    expect(toProductResponse(product({ descriptionHtml: null }), chain).descriptionHtml).toBeNull();
  });
});

describe('toProductResponse: biến thể', () => {
  const variants = [
    {
      id: '22',
      title: '88ml',
      sku: null,
      salePrice: null,
      originalPrice: null,
      stockQuantity: 0,
      imageUrl: null,
    },
    {
      id: '21',
      title: 'SH01 Treasure Pond / 6g',
      sku: '6979009300241',
      salePrice: 245000,
      originalPrice: 350000,
      stockQuantity: 45,
      imageUrl: 'https://cdn/v1.png',
    },
  ];

  it('không trả trường variants khi quan hệ không được nạp (API danh sách)', () => {
    expect(toProductResponse(product(), chain)).not.toHaveProperty('variants');
  });

  it('trả biến thể theo tên trường frontend đọc, product_id là mã SP, theo thứ tự nhập', () => {
    const dto = toProductResponse(product({ variants } as never), chain);

    expect(dto.variants).toEqual([
      {
        product_id: 'SP000010',
        variant_id: '21',
        variant_title: 'SH01 Treasure Pond / 6g',
        option1: 'SH01 Treasure Pond',
        option2: '6g',
        option3: null,
        sale_price: 245000,
        original_price: 350000,
        available: true,
        is_sellable: true,
        stock_quantity: 45,
        inventory_quantity: 45,
        sku: '6979009300241',
        image_url: 'https://cdn/v1.png',
        flash_sale: null,
      },
      {
        product_id: 'SP000010',
        variant_id: '22',
        variant_title: '88ml',
        option1: '88ml',
        option2: null,
        option3: null,
        // Biến thể không có giá riêng thì bán theo giá của sản phẩm.
        sale_price: 245000,
        original_price: 350000,
        available: false,
        is_sellable: true,
        stock_quantity: 0,
        inventory_quantity: 0,
        sku: null,
        image_url: null,
        flash_sale: null,
      },
    ]);
  });

  it('sản phẩm không có biến thể thì trả mảng rỗng', () => {
    expect(toProductResponse(product({ variants: [] }), chain).variants).toEqual([]);
  });
});

describe('toProductResponse: biến thể là đơn vị bán', () => {
  const variant = (
    id: string,
    title: string,
    salePrice: number,
    stockQuantity: number,
    originalPrice: number | null = null,
  ) => ({
    id,
    title,
    sku: null,
    salePrice,
    originalPrice,
    stockQuantity,
    imageUrl: null,
  });

  it('cả hai biến thể còn hàng: biến thể chọn sẵn là biến thể đầu tiên theo id; price_min / price_max theo giá các biến thể', () => {
    const dto = toProductResponse(
      product({
        salePrice: 170000,
        variants: [variant('15132', '50ml', 354000, 68, 395000), variant('15131', '15ml', 170000, 4, 210000)],
      } as never),
      chain,
    );

    expect(dto.default_variant_id).toBe('15131');
    expect(dto.price_min).toBe(170000);
    expect(dto.price_max).toBe(354000);
    expect(
      dto.variants?.map((item) => [item.variant_id, item.sale_price, item.original_price, item.stock_quantity]),
    ).toEqual([
      ['15131', 170000, 210000, 4],
      ['15132', 354000, 395000, 68],
    ]);
  });

  it('price_min / price_max bỏ biến thể giá 0 (hàng tặng, tester "không bán")', () => {
    const dto = toProductResponse(
      product({
        salePrice: 120000,
        variants: [variant('1', '100ml', 120000, 3), variant('2', 'Tester (KHÔNG BÁN)', 0, 0)],
      } as never),
      chain,
    );

    expect([dto.price_min, dto.price_max]).toEqual([120000, 120000]);
  });

  it('price_min / price_max chỉ xét biến thể còn hàng; hết hàng cả thì xét mọi biến thể', () => {
    const variants = [variant('1', '310ml', 189000, 0), variant('2', '500ml', 220000, 110)];
    const dto = toProductResponse(product({ salePrice: 220000, variants } as never), chain);
    expect([dto.price_min, dto.price_max]).toEqual([220000, 220000]);

    const soldOut = toProductResponse(
      product({
        salePrice: 220000,
        variants: [variant('1', '310ml', 189000, 0), variant('2', '500ml', 220000, 0)],
      } as never),
      chain,
    );
    expect([soldOut.price_min, soldOut.price_max]).toEqual([189000, 220000]);
    expect(soldOut.default_variant_id).toBe('1');
  });

  it('biến thể đầu hết hàng, biến thể sau còn hàng: default_variant_id là biến thể còn hàng, giá thẻ nằm trong khoảng giá', () => {
    // SP002029: "1 Ống" 26.000đ hết hàng, "60 Ống" 1.530.000đ còn 2; cột giá sản phẩm đã đồng bộ theo biến thể còn hàng.
    const dto = toProductResponse(
      product({
        salePrice: 1530000,
        variants: [variant('14884', '1 Ống', 26000, 0), variant('14885', '60 Ống', 1530000, 2)],
      } as never),
      chain,
    );

    expect(dto.default_variant_id).toBe('14885');
    expect([dto.price_min, dto.price_max]).toEqual([1530000, 1530000]);
    expect(dto.sale_price).toBeGreaterThanOrEqual(dto.price_min);
    expect(dto.sale_price).toBeLessThanOrEqual(dto.price_max);
  });

  it('biến thể "Không bán" (is_sellable false): không available dù còn hàng, không vào khoảng giá', () => {
    // SP000702: "1 Túi (HÀNG TẶNG KHÔNG BÁN)" 1đ còn 55 trong kho.
    const dto = toProductResponse(
      product({
        salePrice: 780000,
        variants: [
          variant('11761', 'Hộp', 780000, 63, 1500000),
          { ...variant('11762', '1 Túi (HÀNG TẶNG KHÔNG BÁN)', 1, 55), isSellable: false },
        ],
      } as never),
      chain,
    );

    expect(dto.variants?.map((item) => [item.variant_id, item.available, item.is_sellable])).toEqual([
      ['11761', true, true],
      ['11762', false, false],
    ]);
    expect([dto.price_min, dto.price_max]).toEqual([780000, 780000]);
  });

  it('chưa nạp biến thể (hoặc dữ liệu cũ không có): default_variant_id null, price_min = price_max = giá sản phẩm', () => {
    const dto = toProductResponse(product(), chain);

    expect(dto.default_variant_id).toBeNull();
    expect([dto.price_min, dto.price_max]).toEqual([245000, 245000]);
  });
});
