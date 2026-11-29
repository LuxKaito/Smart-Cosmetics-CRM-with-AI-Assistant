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
        inventory_quantity: 45,
        sku: '6979009300241',
        image_url: 'https://cdn/v1.png',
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
        inventory_quantity: 0,
        sku: null,
        image_url: null,
      },
    ]);
  });

  it('sản phẩm không có biến thể thì trả mảng rỗng', () => {
    expect(toProductResponse(product({ variants: [] }), chain).variants).toEqual([]);
  });
});
