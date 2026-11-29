import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';

/** Mã sản phẩm dùng chung với catalog và chatbot, ví dụ SP000001. */
export const PRODUCT_CODE_PATTERN = /^SP\d{6,}$/i;

/** Thân của `POST /cart/items`. `productId` là mã sản phẩm (mục 4.5 của thiết kế). */
export class AddCartItemDto {
  @ApiProperty({ example: 'SP000001' })
  @IsString()
  @Matches(PRODUCT_CODE_PATTERN, { message: 'productId phải là mã sản phẩm dạng SP000001' })
  productId: string;

  @ApiProperty({ minimum: 1, maximum: 999, default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  quantity: number;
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

  @ApiProperty({ description: 'Tồn kho hiện tại; 0 khi sản phẩm ngừng bán' })
  stock: number;

  @ApiProperty()
  isActive: boolean;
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

  @ApiPropertyOptional({ nullable: true, description: 'Chưa hỗ trợ biến thể trong giỏ; luôn null' })
  selectedVariant: null;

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
