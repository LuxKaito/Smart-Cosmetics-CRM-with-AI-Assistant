import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

/** Mã sản phẩm dùng chung với catalog và chatbot, ví dụ SP000001. */
export const PRODUCT_CODE_PATTERN = /^SP\d{6,}$/i;

/** Khoá chính bigint của biến thể sản phẩm, gửi dạng chuỗi số. */
export const CART_VARIANT_ID_PATTERN = /^\d{1,19}$/;

/** Thân của `POST /cart/items`. `productId` là mã sản phẩm (mục 4.5 của thiết kế). */
export class AddCartItemDto {
  @ApiProperty({ example: 'SP000001' })
  @IsString()
  @Matches(PRODUCT_CODE_PATTERN, { message: 'productId phải là mã sản phẩm dạng SP000001' })
  productId: string;

  @ApiPropertyOptional({
    description:
      'Biến thể (variants[].variant_id của trang sản phẩm). Bắt buộc khi sản phẩm có hơn một biến thể (thiếu: 400 ' +
      'VARIANT_REQUIRED); không thuộc sản phẩm: 400 VARIANT_INVALID; sản phẩm một biến thể thì bỏ trống được.',
    example: '15132',
  })
  @IsOptional()
  @IsString()
  @Matches(CART_VARIANT_ID_PATTERN, { message: 'variantId phải là chuỗi số' })
  variantId?: string;

  @ApiProperty({ minimum: 1, maximum: 999, default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity: number;
}

/** Tham số `?variantId=` của `PATCH` / `DELETE /cart/items/:productId`; bỏ trống = biến thể mặc định. */
export class CartItemVariantQueryDto {
  @ApiPropertyOptional({ description: 'Biến thể của dòng giỏ; bỏ trống = biến thể mặc định', example: '15132' })
  @IsOptional()
  @IsString()
  @Matches(CART_VARIANT_ID_PATTERN, { message: 'variantId phải là chuỗi số' })
  variantId?: string;
}

/** Thân của `PATCH /cart/items/:productId`. */
export class UpdateCartItemDto {
  @ApiProperty({ minimum: 1, maximum: 999 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity: number;
}

/** Thông tin hiện tại của sản phẩm trong một dòng giỏ; tên trường theo `frontend_v2/src/services/cartService.ts`. */
export class CartProductDto {
  @ApiProperty({ description: 'Mã sản phẩm' })
  _id: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Slug trang sản phẩm (/products/{slug}); null khi catalog không trả lời (link dùng mã SP)',
  })
  slug: string | null;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  brand: string | null;

  @ApiProperty({ description: 'Giá bán hiện tại' })
  price: number;

  @ApiProperty()
  sale_price: number;

  @ApiPropertyOptional({ nullable: true })
  original_price: number | null;

  @ApiProperty({ type: [String] })
  images: string[];

  @ApiPropertyOptional({ nullable: true })
  image_url: string | null;

  @ApiProperty({ description: 'Tồn kho hiện tại của biến thể trong dòng; 0 khi sản phẩm ngừng bán' })
  stock: number;

  @ApiProperty()
  isActive: boolean;
}

/** Biến thể của một dòng giỏ. */
export class CartSelectedVariantDto {
  @ApiProperty({ example: '15132' })
  variant_id: string;

  @ApiProperty({ example: '50ml' })
  variant_title: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Nhãn phân loại của sản phẩm (hiện "{variant_label}: {variant_title}", VD "Dung tích: 50ml"); null = "Phân loại" ' +
      '(sản phẩm chưa chọn nhãn, hoặc catalog không trả lời)',
    example: 'Dung tích',
  })
  variant_label?: string | null;
}

export class CartItemResponseDto {
  @ApiProperty({ type: CartProductDto })
  productId: CartProductDto;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ description: 'Giá bán hiện tại lấy từ catalog; khi catalog không trả lời thì là giá đã chụp' })
  priceSnapshot: number;

  @ApiProperty()
  productNameSnapshot: string;

  @ApiPropertyOptional({ nullable: true })
  imageSnapshot: string | null;

  @ApiPropertyOptional({
    type: CartSelectedVariantDto,
    nullable: true,
    description:
      'Biến thể của dòng (dòng cũ không mang biến thể = biến thể mặc định). Gửi lại variant_id ở ?variantId= khi sửa ' +
      'số lượng hoặc xoá dòng. null khi sản phẩm không có biến thể hoặc catalog không trả lời mà dòng chưa chụp tên.',
  })
  selectedVariant: CartSelectedVariantDto | null;

  @ApiProperty({
    description:
      'Dòng đang hưởng giá flash sale (priceSnapshot, sale_price là giá flash); hiện nhãn "Flash sale". Hết giờ, hết ' +
      'suất hoặc số lượng vượt flash_sale_limit thì false và dòng về giá thường.',
  })
  flash_sale: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Giới hạn mua giá flash mỗi đơn khi sản phẩm đang có flash sale còn suất; null khi không có. Đặt hàng với số ' +
      'lượng lớn hơn sẽ bị lỗi FLASH_SALE_LIMIT_EXCEEDED.',
  })
  flash_sale_limit: number | null;
}

/** Giỏ hàng trả cho frontend. Không trả băm của cart_token (lỗi của backend cũ). */
export class CartDto {
  @ApiPropertyOptional({ nullable: true, description: 'null khi khách chưa có giỏ' })
  _id: string | null;

  @ApiProperty({ example: 'active' })
  status: string;

  @ApiPropertyOptional({ nullable: true })
  expiresAt: string | null;

  @ApiProperty({ type: [CartItemResponseDto] })
  items: CartItemResponseDto[];
}

export class CartResponseDto {
  @ApiProperty({ type: CartDto })
  cart: CartDto;

  @ApiPropertyOptional({ description: "'set' khi BFF vừa đặt cookie cart_token mới" })
  cartToken?: 'set';
}
