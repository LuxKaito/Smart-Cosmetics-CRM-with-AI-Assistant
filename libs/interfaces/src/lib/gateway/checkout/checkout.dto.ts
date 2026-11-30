import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { VoucherResponseDto } from '../voucher/voucher.dto';

/** Tham số của `GET /checkout/summary`. */
export class CheckoutSummaryQueryDto {
  @ApiPropertyOptional({ description: 'Tỉnh/thành giao hàng, để tính phí vận chuyển' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  province?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherCode?: string;
}

export class CheckoutSummaryItemDto {
  @ApiProperty({ description: 'Mã sản phẩm' })
  productId: string;

  @ApiPropertyOptional({ nullable: true, description: 'Biến thể của dòng; null khi sản phẩm không có biến thể' })
  variant_id: string | null;

  @ApiPropertyOptional({ nullable: true, example: '50ml' })
  variant_title: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Nhãn phân loại của sản phẩm ("Dung tích: 50ml"); null = "Phân loại"',
    example: 'Dung tích',
  })
  variant_label: string | null;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  image: string | null;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ description: 'Giá bán hiện tại' })
  unitPrice: number;

  @ApiProperty({ description: 'Giá gốc; không nhỏ hơn giá bán' })
  originalUnitPrice: number;

  @ApiProperty()
  lineTotal: number;

  @ApiProperty()
  lineOriginalTotal: number;

  @ApiProperty()
  lineDiscount: number;

  @ApiProperty({ description: 'Giá lúc bỏ vào giỏ' })
  priceSnapshot: number;

  @ApiProperty({ description: 'Giá bán đã đổi so với lúc bỏ vào giỏ' })
  priceChanged: boolean;

  @ApiProperty({ description: 'Dòng tính giá flash sale (unitPrice là giá flash); hiện nhãn "Flash sale"' })
  flash_sale: boolean;
}

export class DeliveryWindowDto {
  @ApiProperty()
  from: string;

  @ApiProperty()
  to: string;
}

export class CheckoutShippingDto {
  @ApiProperty({ example: 'standard' })
  method: string;

  @ApiProperty()
  deliveryLabel: string;

  @ApiProperty({ enum: ['inner_hcm', 'nationwide'] })
  zone: 'inner_hcm' | 'nationwide';

  @ApiProperty()
  fee: number;

  @ApiProperty({ description: 'Phí trước khi áp dụng miễn phí vận chuyển' })
  feeBeforeDiscount: number;

  @ApiProperty()
  freeShippingApplied: boolean;

  @ApiProperty()
  freeShippingThreshold: number;

  @ApiProperty()
  estimatedDeliveryMinDays: number;

  @ApiProperty()
  estimatedDeliveryMaxDays: number;

  @ApiProperty({ description: 'Ngày giao muộn nhất dự kiến (ISO)' })
  estimatedDeliveryDate: string;

  @ApiProperty()
  estimatedDeliveryText: string;

  @ApiProperty({ type: DeliveryWindowDto })
  estimatedDeliveryWindow: DeliveryWindowDto;
}

/** Tóm tắt thanh toán; mọi số tiền do máy chủ tính lại từ giá hiện tại của catalog. */
export class CheckoutSummaryResponseDto {
  @ApiProperty()
  cartId: string;

  @ApiProperty({ type: [CheckoutSummaryItemDto] })
  items: CheckoutSummaryItemDto[];

  @ApiProperty({ description: 'Tạm tính: tổng giá gốc của các dòng hàng' })
  subtotal: number;

  @ApiProperty({ description: 'Tổng giảm giá = giảm giá sản phẩm + voucher' })
  discount: number;

  @ApiProperty()
  itemDiscount: number;

  @ApiProperty()
  voucherDiscount: number;

  @ApiPropertyOptional({ type: VoucherResponseDto, nullable: true })
  voucher: VoucherResponseDto | null;

  @ApiProperty({
    type: [VoucherResponseDto],
    description: 'Ví voucher của khách, kèm tình trạng dùng được với giỏ này',
  })
  availableVouchers: VoucherResponseDto[];

  @ApiProperty()
  shippingFee: number;

  @ApiProperty()
  total: number;

  @ApiProperty({ type: CheckoutShippingDto })
  shipping: CheckoutShippingDto;

  @ApiProperty({ enum: PAYMENT_METHOD, isArray: true, example: ['COD', 'SEPAY'] })
  availablePaymentMethods: PAYMENT_METHOD[];
}
