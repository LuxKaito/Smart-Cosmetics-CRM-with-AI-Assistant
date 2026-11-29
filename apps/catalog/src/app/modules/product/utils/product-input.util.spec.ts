import { formatProductCode, normalizeProductInput, productCodeNumber } from './product-input.util';

const valid = { name: 'Kem Chống Nắng', sale_price: 250000, stock: 12 };

describe('mã sản phẩm', () => {
  it('ghép SP với 6 chữ số, số lớn hơn thì dài hơn chứ không cắt', () => {
    expect(formatProductCode(1)).toBe('SP000001');
    expect(formatProductCode(2289)).toBe('SP002289');
    expect(formatProductCode(1234567)).toBe('SP1234567');
  });

  it('đọc lại phần số của mã; mã không đúng dạng thì trả null', () => {
    expect(productCodeNumber('SP002288')).toBe(2288);
    expect(productCodeNumber('sp000010')).toBe(10);
    expect(productCodeNumber('KH0001')).toBeNull();
    expect(productCodeNumber('SPabc')).toBeNull();
  });
});

describe('normalizeProductInput: tạo mới', () => {
  it('nhận payload tối thiểu và điền giá trị mặc định', () => {
    const { value, errors } = normalizeProductInput(valid, { partial: false });

    expect(errors).toEqual([]);
    expect(value).toMatchObject({ name: 'Kem Chống Nắng', salePrice: 250000, stockQuantity: 12, isActive: true });
    expect(value.originalPrice).toBeNull();
  });

  it('gộp khoảng trắng và chuẩn hoá Unicode ở các trường một dòng, giữ xuống dòng ở mô tả', () => {
    const { value } = normalizeProductInput(
      { ...valid, name: '  Kem   Chống  Nắng ', brand: ' La  Roche-Posay ', description: ' Dòng 1\nDòng 2 ' },
      { partial: false },
    );

    expect(value.name).toBe('Kem Chống Nắng');
    expect(value.brand).toBe('La Roche-Posay');
    expect(value.description).toBe('Dòng 1\nDòng 2');
  });

  it('hiểu các tên trường thay thế mà frontend và backend cũ dùng', () => {
    const { value } = normalizeProductInput(
      {
        product_name_vn: 'Son Kem',
        product_name_en: 'Lip Cream',
        sale_price: '199000',
        stock: '5',
        usageInstructions: 'Thoa đều',
        detailDescription: 'Mô tả chi tiết',
        category: 'Trang Điểm',
        subcategory: 'Trang Điểm Môi',
        product_type: 'Son Kem / Tint',
      },
      { partial: false },
    );

    expect(value).toMatchObject({
      name: 'Son Kem',
      nameEn: 'Lip Cream',
      salePrice: 199000,
      stockQuantity: 5,
      usageInstructions: 'Thoa đều',
      description: 'Mô tả chi tiết',
      categoryPath: ['Trang Điểm', 'Trang Điểm Môi', 'Son Kem / Tint'],
    });
  });

  it('ưu tiên category_level_1..4, rồi tới mảng categories', () => {
    expect(
      normalizeProductInput(
        { ...valid, category_level_1: 'Sức Khỏe - Làm Đẹp', category_level_2: 'Trang Điểm', category: 'Khác' },
        { partial: false },
      ).value.categoryPath,
    ).toEqual(['Sức Khỏe - Làm Đẹp', 'Trang Điểm']);
    expect(
      normalizeProductInput({ ...valid, categories: ['A', 'B', 'C'] }, { partial: false }).value.categoryPath,
    ).toEqual(['A', 'B', 'C']);
  });

  it('các cấp danh mục để trống hết thì coi như không gửi', () => {
    const { value } = normalizeProductInput(
      { ...valid, category_level_1: '', category_level_2: ' ' },
      { partial: false },
    );
    expect(value.categoryPath).toBeUndefined();
  });

  it('bỏ giá gốc khi để trống; giữ khi là số hợp lệ', () => {
    expect(normalizeProductInput({ ...valid, original_price: '' }, { partial: false }).value.originalPrice).toBeNull();
    expect(
      normalizeProductInput({ ...valid, original_price: null }, { partial: false }).value.originalPrice,
    ).toBeNull();
    expect(normalizeProductInput({ ...valid, original_price: 300000 }, { partial: false }).value.originalPrice).toBe(
      300000,
    );
  });

  it('gộp image_url và images, bỏ trùng, ảnh đại diện đứng đầu', () => {
    const { value } = normalizeProductInput(
      { ...valid, image_url: 'https://cdn/b.png', images: ['https://cdn/a.png', ' https://cdn/b.png ', ''] },
      { partial: false },
    );
    expect(value.images).toEqual(['https://cdn/b.png', 'https://cdn/a.png']);
    expect(value.replaceImages).toBe(true);
  });

  it('chỉ có image_url thì đặt ảnh đại diện mà không thay cả bộ ảnh', () => {
    const { value } = normalizeProductInput({ ...valid, image_url: 'https://cdn/b.png' }, { partial: false });
    expect(value.images).toEqual(['https://cdn/b.png']);
    expect(value.replaceImages).toBe(false);
  });

  it('tách loại da từ chuỗi cách nhau bằng dấu phẩy hoặc từ mảng', () => {
    expect(
      normalizeProductInput({ ...valid, skin_type: 'Da dầu/Hỗn hợp dầu,  Da mụn , da mụn' }, { partial: false }).value
        .skinTypes,
    ).toEqual(['Da dầu/Hỗn hợp dầu', 'Da mụn']);
    expect(normalizeProductInput({ ...valid, skin_type: '' }, { partial: false }).value.skinTypes).toEqual([]);
    expect(normalizeProductInput(valid, { partial: false }).value.skinTypes).toBeUndefined();
  });

  it.each([
    ['thiếu tên', { sale_price: 1, stock: 1 }, 'name'],
    ['tên quá ngắn', { ...valid, name: 'A' }, 'name'],
    ['thiếu giá bán', { name: 'Son Kem', stock: 1 }, 'sale_price'],
    ['giá bán âm', { ...valid, sale_price: -1 }, 'sale_price'],
    ['giá bán không phải số', { ...valid, sale_price: 'abc' }, 'sale_price'],
    ['giá gốc âm', { ...valid, original_price: -5 }, 'original_price'],
    ['tồn kho lẻ', { ...valid, stock: 1.5 }, 'stock'],
    ['tồn kho âm', { ...valid, stock: -1 }, 'stock'],
    ['ảnh không phải đường dẫn', { ...valid, image_url: 'javascript:alert(1)' }, 'image'],
    ['slug có ký tự lạ', { ...valid, slug: 'Kem Chống Nắng' }, 'slug'],
    ['slug có dạng mã SP', { ...valid, slug: 'sp000123' }, 'slug'],
    ['quá 4 cấp danh mục', { ...valid, categories: ['a', 'b', 'c', 'd', 'e'] }, 'categories'],
    ['isActive không phải boolean', { ...valid, isActive: 'yes' }, 'isActive'],
  ])('báo lỗi khi %s', (_label, payload, field) => {
    const { errors } = normalizeProductInput(payload, { partial: false });
    expect(errors.some((error) => error.startsWith(field))).toBe(true);
  });

  it('thân request không phải object thì báo lỗi chứ không ném ngoại lệ', () => {
    expect(normalizeProductInput(null, { partial: false }).errors.length).toBeGreaterThan(0);
    expect(normalizeProductInput('abc', { partial: false }).errors.length).toBeGreaterThan(0);
  });
});

describe('normalizeProductInput: sửa một phần', () => {
  it('chỉ trả những trường có trong payload', () => {
    const { value, errors } = normalizeProductInput({ isActive: true }, { partial: true });

    expect(errors).toEqual([]);
    expect(value).toEqual({ isActive: true });
  });

  it('chuỗi rỗng ở trường tuỳ chọn nghĩa là xoá giá trị', () => {
    const { value } = normalizeProductInput({ brand: '', sku: '', description: '' }, { partial: true });
    expect(value).toEqual({ brand: null, sku: null, description: null });
  });

  it('image_url rỗng thì không đụng tới ảnh; slug rỗng thì giữ slug cũ', () => {
    const { value } = normalizeProductInput({ image_url: '', slug: '' }, { partial: true });
    expect(value).toEqual({});
  });

  it('nhãn phân loại: nhận nhãn của danh sách (gộp khoảng trắng), null / rỗng = tự động, sai thì báo lỗi', () => {
    expect(normalizeProductInput({ variantLabel: 'Dung tích' }, { partial: true })).toEqual({
      value: { variantLabel: 'Dung tích' },
      errors: [],
    });
    expect(normalizeProductInput({ variant_label: ' Màu sắc/Dung  tích ' }, { partial: true }).value).toEqual({
      variantLabel: 'Màu sắc / Dung tích',
    });
    expect(normalizeProductInput({ variantLabel: null }, { partial: true }).value).toEqual({ variantLabel: null });
    expect(normalizeProductInput({ variantLabel: '' }, { partial: true }).value).toEqual({ variantLabel: null });
    expect(normalizeProductInput({ variantLabel: 'Màu' }, { partial: true }).errors).toEqual([
      expect.stringMatching(/^variantLabel:/),
    ]);
    expect(normalizeProductInput({ variantLabel: 3 }, { partial: true }).errors).toHaveLength(1);
    // Không gửi: giữ nhãn đang có.
    expect(normalizeProductInput({ name: 'Son môi' }, { partial: true }).value).not.toHaveProperty('variantLabel');
  });

  it('vẫn kiểm tra giá trị của trường được gửi', () => {
    expect(normalizeProductInput({ sale_price: -1 }, { partial: true }).errors).toHaveLength(1);
    expect(normalizeProductInput({ name: '' }, { partial: true }).errors).toHaveLength(1);
  });
});
