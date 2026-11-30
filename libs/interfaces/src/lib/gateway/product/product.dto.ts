import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/** Số thương hiệu tối đa của một lần lọc nhiều thương hiệu. */
export const PRODUCT_BRANDS_MAX = 50;

/**
 * `brands` -> mảng tên: nhận lặp tham số (`?brands=A&brands=B`, dùng được với tên có dấu phẩy) hoặc một chuỗi cách nhau
 * bằng dấu phẩy (`?brands=A,B`). Bỏ khoảng trắng thừa, bỏ phần tử rỗng.
 */
export const toBrandList = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null || value === '') return undefined;
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(parts)) return parts;
  return parts.map((part) => (typeof part === 'string' ? part.trim() : part)).filter((part) => part !== '');
};

/** Tham số của `GET /products`. Tên trường giữ nguyên như frontend đang gửi. */
export class ProductListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description:
      'createdAt, soldCount, price (giá bán), rating, discountPercent (% giảm so với giá gốc); thêm dấu - phía trước ' +
      'để giảm dần (-discountPercent: giảm nhiều nhất trước)',
    example: '-createdAt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sort?: string;

  @ApiPropertyOptional({ description: 'Từ khoá, tìm không phân biệt dấu' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({
    description:
      'Slug trang danh mục (`/collections/{slug}`): sản phẩm của danh mục đó và mọi danh mục con; `all` = không lọc. ' +
      'Có collection thì bỏ qua category / subcategory.',
    example: 'ma-hong',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  collection?: string;

  @ApiPropertyOptional({ description: 'Tên danh mục cấp 1 hoặc cấp 2 (cách cũ, còn nhận để tương thích)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  category?: string;

  @ApiPropertyOptional({ description: 'Tên danh mục cấp 3 hoặc cấp 4 (cách cũ, còn nhận để tương thích)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subcategory?: string;

  @ApiPropertyOptional({ description: 'Một thương hiệu, đúng tên (không phân biệt hoa thường)' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: PRODUCT_BRANDS_MAX,
    description:
      'Nhiều thương hiệu (sản phẩm thuộc MỘT trong các thương hiệu): lặp tham số ?brands=A&brands=B hoặc ?brands=A,B. ' +
      'Gửi kèm brand thì gộp chung.',
  })
  @IsOptional()
  @Transform(toBrandList)
  @IsArray()
  @ArrayMaxSize(PRODUCT_BRANDS_MAX)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  brands?: string[];

  @ApiPropertyOptional({ description: 'Tên loại da' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  skin_type?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPrice?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({ description: 'true: chỉ lấy sản phẩm còn hàng' })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
  )
  @IsBoolean()
  inStock?: boolean;
}

export const FLASH_SALE_STATUSES = ['UPCOMING', 'ACTIVE', 'ENDED', 'STOPPED'] as const;
/**
 * Trạng thái suy ra của một đợt flash sale: STOPPED khi quản trị đã dừng (`is_active` = false), còn lại theo giờ máy chủ:
 * UPCOMING trước `starts_at`, ACTIVE trong khung giờ, ENDED từ `ends_at`.
 */
export type FlashSaleStatus = (typeof FLASH_SALE_STATUSES)[number];

/** Thông tin flash sale của một sản phẩm (hợp đồng "FlashInfo" của kế hoạch flash sale). */
export class FlashInfoDto {
  @ApiProperty({ description: 'Khoá chính của dòng flash sale, dạng chuỗi', example: '12' })
  item_id: string;

  @ApiProperty({ example: 'FS-20261129-01' })
  sale_code: string;

  @ApiProperty({ example: 99000 })
  flash_price: number;

  @ApiProperty({ description: 'Giá bán thường hiện tại', example: 159000 })
  regular_price: number;

  @ApiProperty({ example: 100 })
  quota: number;

  @ApiProperty({ example: 37 })
  sold: number;

  @ApiProperty({
    description:
      'Suất còn mua được = min(quota − sold, variant_stock); 0 khi hết suất hoặc biến thể được gắn suất hết hàng ' +
      '(khi đó sản phẩm giữ giá thường)',
    example: 63,
  })
  remaining: number;

  @ApiPropertyOptional({
    description:
      'Số còn bán được của biến thể được gắn suất (0 khi biến thể không bán). 0 thì thẻ hiện "Hết hàng" thay vì giá flash.',
    example: 4,
  })
  variant_stock?: number;

  @ApiProperty({ description: 'Số lượng tối đa được mua giá flash trong một đơn', example: 2 })
  per_order_limit: number;

  @ApiProperty({ example: '2026-11-29T01:00:00.000Z' })
  starts_at: string;

  @ApiProperty({ example: '2026-12-02T01:00:00.000Z' })
  ends_at: string;

  @ApiProperty({ enum: FLASH_SALE_STATUSES })
  status: FlashSaleStatus;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Biến thể được gắn suất flash (chỉ mua đúng biến thể này mới được giá flash)',
    example: '15132',
  })
  variant_id?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '50ml' })
  variant_title?: string | null;
}

/** Biến thể của sản phẩm (dung tích, màu…). Tên trường theo `ProductVariant` trong `frontend_v2/src/types/product.ts`. */
export class ProductVariantResponseDto {
  @ApiProperty({ description: 'Mã sản phẩm, ví dụ SP000001' })
  product_id: string;

  @ApiProperty({ description: 'Khoá chính của biến thể, dạng chuỗi' })
  variant_id: string;

  @ApiProperty({ example: 'SH01 Treasure Pond / 6g' })
  variant_title: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Phần thứ nhất của tên biến thể (các phần cách nhau bằng " / ")',
  })
  option1: string | null;

  @ApiPropertyOptional({ nullable: true })
  option2: string | null;

  @ApiPropertyOptional({ nullable: true })
  option3: string | null;

  @ApiProperty({ description: 'Giá bán của biến thể; biến thể không có giá riêng thì là giá của sản phẩm' })
  sale_price: number;

  @ApiPropertyOptional({ nullable: true, description: 'Giá gốc; null khi không cao hơn giá bán' })
  original_price: number | null;

  @ApiProperty({ description: 'Mua được ngay: đang bán (is_sellable), giá > 0 và còn hàng' })
  available: boolean;

  @ApiProperty({
    description:
      '"Đang bán". false: hàng tặng, tester, mã chưa có giá — trang sản phẩm hiện nhãn "Không bán", không thêm vào giỏ ' +
      'được (400 VARIANT_INVALID) và không làm nguồn giá của sản phẩm.',
  })
  is_sellable: boolean;

  @ApiProperty({
    description:
      'Số còn bán được của biến thể (tồn kho thật, đã trừ phần đang giữ cho đơn). Giữ hàng tính theo biến thể.',
  })
  stock_quantity: number;

  @ApiProperty({ description: 'Bản sao của `stock_quantity` (tên cũ, giữ để tương thích)' })
  inventory_quantity: number;

  @ApiPropertyOptional({ nullable: true })
  sku: string | null;

  @ApiPropertyOptional({ nullable: true })
  image_url: string | null;

  @ApiPropertyOptional({
    type: FlashInfoDto,
    nullable: true,
    description:
      'Chỉ có ở API công khai: suất flash sale đang chạy gắn với ĐÚNG biến thể này, null ở biến thể khác. Còn suất thì ' +
      'sale_price của biến thể = flash_price, original_price = giá gốc (hoặc giá thường) của biến thể.',
  })
  flash_sale?: FlashInfoDto | null;
}

/** Sản phẩm trả cho frontend. Tên trường theo `frontend_v2/src/types/product.ts`. */
export class ProductResponseDto {
  @ApiProperty({ description: 'Mã sản phẩm, ví dụ SP000001' })
  _id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  product_name_vn: string;

  @ApiPropertyOptional({ nullable: true })
  product_name_en: string | null;

  @ApiProperty()
  slug: string;

  @ApiPropertyOptional({ nullable: true })
  sku: string | null;

  @ApiPropertyOptional({ nullable: true })
  brand: string | null;

  @ApiProperty({ description: 'Giá bán của biến thể làm nguồn giá (default_variant_id), đơn vị đồng' })
  sale_price: number;

  @ApiPropertyOptional({ nullable: true, description: 'Giá gốc; null khi không cao hơn giá bán' })
  original_price: number | null;

  @ApiProperty()
  discount_percent: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Biến thể chọn sẵn ở trang chi tiết, cũng là biến thể làm nguồn giá cấp sản phẩm: bán được và còn hàng đầu tiên ' +
      'theo id; hết hàng cả thì bán được đầu tiên; không có thì biến thể đầu. null khi sản phẩm chưa có biến thể (dữ liệu cũ)',
  })
  default_variant_id: string | null;

  @ApiProperty({
    description:
      'Giá bán thấp nhất trong các biến thể đang bán (giá > 0), theo giá đang áp (giá flash nếu biến thể có suất); ' +
      'thẻ sản phẩm hiện "từ …" khi price_min < price_max',
  })
  price_min: number;

  @ApiProperty({ description: 'Giá bán cao nhất trong các biến thể đang bán, cùng cách tính với price_min' })
  price_max: number;

  @ApiPropertyOptional({ nullable: true })
  image_url: string | null;

  @ApiProperty({ type: [String] })
  images: string[];

  @ApiPropertyOptional({ description: 'Danh mục cấp 2' })
  category?: string;

  @ApiPropertyOptional({ description: 'Danh mục cấp 3' })
  subcategory?: string;

  @ApiProperty({ type: [String], description: 'Tên các cấp danh mục, từ cấp 1' })
  categories: string[];

  @ApiProperty({
    type: [String],
    description: 'Slug các cấp danh mục, cùng thứ tự với `categories`; link trang danh mục là /collections/{slug}',
  })
  category_slugs: string[];

  @ApiPropertyOptional()
  category_level_1?: string;

  @ApiPropertyOptional()
  category_level_2?: string;

  @ApiPropertyOptional()
  category_level_3?: string;

  @ApiPropertyOptional()
  category_level_4?: string;

  @ApiPropertyOptional({ description: 'Loại sản phẩm = danh mục cấp 4; form quản trị đọc và gửi lại trường này' })
  product_type?: string;

  @ApiPropertyOptional({ nullable: true })
  benefits: string | null;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiPropertyOptional({ nullable: true })
  shortDescription: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Mô tả đầy đủ dạng HTML đã lọc ở backend (h2–h4, p, danh sách, bảng, ảnh https *.hstatic.net); chỉ có ở API ' +
      'chi tiết sản phẩm; null khi chưa có, lúc đó hiển thị `description` (chữ thường)',
  })
  descriptionHtml?: string | null;

  @ApiPropertyOptional({ nullable: true })
  ingredients: string | null;

  @ApiPropertyOptional({ nullable: true })
  usage_instructions: string | null;

  @ApiPropertyOptional({ nullable: true })
  usageInstructions: string | null;

  @ApiPropertyOptional({ nullable: true })
  skin_type: string | null;

  @ApiPropertyOptional({ nullable: true })
  volume: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 40,
    description:
      'Nhãn phân loại: chữ đứng trước tên biến thể ở trang sản phẩm, thẻ flash sale, giỏ, đơn ("Dung tích: 15ml", ' +
      '"Màu sắc: Brick Red"). Một trong Dung tích, Khối lượng, Màu sắc, Mùi hương, Kích thước, Phân loại, hoặc hai nhãn ' +
      'ghép " / " ("Màu sắc / Dung tích"); null = hiện "Phân loại"',
    example: 'Dung tích',
  })
  variant_label: string | null;

  @ApiPropertyOptional({ nullable: true })
  origin: string | null;

  @ApiProperty()
  rating: number;

  @ApiProperty()
  review_count: number;

  @ApiProperty()
  stock: number;

  @ApiProperty()
  soldCount: number;

  @ApiProperty()
  isActive: boolean;

  @ApiPropertyOptional({
    type: [ProductVariantResponseDto],
    description: 'Chỉ có ở API chi tiết sản phẩm (công khai và quản trị), theo id tăng dần; biến thể đầu là mặc định',
  })
  variants?: ProductVariantResponseDto[];

  @ApiPropertyOptional({
    type: FlashInfoDto,
    nullable: true,
    description:
      'Chỉ có ở API công khai (GET /products, GET /products/:id, GET /flash-sales/current): suất flash sale đang chạy ' +
      'của sản phẩm (kèm variant_id, variant_title của biến thể được gắn suất), null khi không có. Ưu tiên suất của ' +
      'biến thể mặc định. Chỉ khi suất gắn với biến thể mặc định và còn suất thì sale_price = flash_price, ' +
      'original_price = giá gốc (hoặc giá thường), discount_percent tính lại; hết suất thì giữ giá thường, remaining = 0.',
  })
  flash_sale?: FlashInfoDto | null;
}

export class PaginationDto {
  @ApiProperty()
  page: number;

  @ApiProperty()
  limit: number;

  @ApiProperty()
  total: number;

  @ApiProperty()
  pages: number;
}

export class ProductListResponseDto {
  @ApiProperty({ type: [ProductResponseDto] })
  items: ProductResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;
}

export class ProductDetailResponseDto {
  @ApiProperty({ type: ProductResponseDto })
  product: ProductResponseDto;
}

/** Một lựa chọn của bộ lọc kèm số sản phẩm đang bán khớp lựa chọn đó. */
export class ProductFilterOptionDto {
  @ApiProperty({ example: 'La Roche-Posay' })
  name: string;

  @ApiProperty({ minimum: 1, description: 'Số sản phẩm đang bán' })
  count: number;
}

/** Giá bán thấp nhất, cao nhất của các sản phẩm đang bán (đồng); cả hai là 0 khi chưa có sản phẩm nào. */
export class PriceRangeDto {
  @ApiProperty({ example: 25000 })
  min: number;

  @ApiProperty({ example: 3788000 })
  max: number;
}

/** Dữ liệu bộ lọc công khai của `GET /products/filters`; chỉ có lựa chọn có ít nhất một sản phẩm đang bán. */
export class ProductFiltersResponseDto {
  @ApiProperty({ type: [ProductFilterOptionDto], description: 'Thương hiệu, nhiều sản phẩm trước' })
  brands: ProductFilterOptionDto[];

  @ApiProperty({ type: [ProductFilterOptionDto], description: 'Loại da, theo thứ tự của bảng tra cứu' })
  skinTypes: ProductFilterOptionDto[];

  @ApiProperty({
    type: PriceRangeDto,
    description: 'Khoảng giá thật cho thanh trượt giá (cùng cột với minPrice/maxPrice)',
  })
  priceRange: PriceRangeDto;
}

/** Một trang danh mục trong menu, bộ lọc, breadcrumb. */
export class CollectionLinkDto {
  @ApiProperty({ example: 'Má Hồng' })
  name: string;

  @ApiProperty({ example: 'ma-hong' })
  slug: string;
}

/** Một danh mục cấp 2–4 trong `collections` của `GET /products/categories`. */
export class CollectionSummaryDto {
  @ApiProperty({ example: 'ma-hong' })
  slug: string;

  @ApiProperty({ example: 'Má Hồng' })
  name: string;

  @ApiProperty({ minimum: 2, maximum: 4 })
  level: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Slug danh mục cha; null với danh mục cấp 2',
    example: 'trang-diem-mat',
  })
  parent_slug: string | null;
}

/** `GET /products/collections/{slug}`: tiêu đề, breadcrumb và danh mục con của trang `/collections/{slug}`. */
export class CollectionResponseDto {
  @ApiProperty({ example: 'ma-hong' })
  slug: string;

  @ApiProperty({ example: 'Má Hồng' })
  name: string;

  @ApiProperty({ description: 'Cấp của danh mục; 0 với `all` (tất cả sản phẩm)' })
  level: number;

  @ApiProperty({
    type: [CollectionLinkDto],
    description: 'Từ danh mục cấp 2 tới chính danh mục này (gồm cả nó); rỗng với `all`',
  })
  breadcrumb: CollectionLinkDto[];

  @ApiProperty({
    type: [CollectionLinkDto],
    description: 'Danh mục con trực tiếp (không gồm "Chưa phân loại"); với `all` là các danh mục cấp 2',
  })
  children: CollectionLinkDto[];

  @ApiProperty({
    type: [CollectionLinkDto],
    description:
      'Tối đa 8 loại sản phẩm bán chạy nhất bên dưới danh mục (cấp 4; danh mục cấp 3 không có loại cụ thể thì dùng chính nó), ' +
      'chỉ tính sản phẩm đang bán còn hàng, bỏ dụng cụ / phụ kiện và loại có dưới 4 sản phẩm. Dùng cho tab "Chăm sóc toàn diện".',
  })
  popular_types: CollectionLinkDto[];
}

export class CategorySummaryResponseDto {
  @ApiProperty({ type: [String], description: 'Tên danh mục cấp 2' })
  categories: string[];

  @ApiProperty({ type: [String], description: 'Tên danh mục cấp 3' })
  subcategories: string[];

  @ApiProperty({ description: 'Danh mục cấp 2 → các danh mục cấp 3 bên dưới' })
  subcategoriesByCategory: Record<string, string[]>;

  @ApiProperty({
    description:
      'Danh mục cấp 2 → danh mục cấp 3 → các loại sản phẩm cấp 4 (không gồm "Chưa phân loại"). ' +
      'Lọc theo loại: gửi tên loại ở tham số `subcategory` (nhận cả cấp 3 và cấp 4) cùng `category`.',
    example: { 'Trang Điểm': { 'Trang Điểm Mặt': ['Kem Lót', 'Kem Nền'] } },
  })
  typesBySubcategory: Record<string, Record<string, string[]>>;

  @ApiProperty({
    type: [CollectionSummaryDto],
    description: 'Mọi trang danh mục cấp 2–4 (không gồm "Chưa phân loại"), cha đứng trước con',
  })
  collections: CollectionSummaryDto[];
}
