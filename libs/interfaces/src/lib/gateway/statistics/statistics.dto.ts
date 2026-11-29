import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsOptional } from 'class-validator';

export const OVERVIEW_PRESETS = ['7d', '30d', 'month', 'custom'] as const;
export type OverviewPreset = (typeof OVERVIEW_PRESETS)[number];

/** Tham số của `GET /admin/overview`. Ngày hiểu theo giờ Việt Nam. */
export class AdminOverviewQueryDto {
  @ApiPropertyOptional({
    enum: OVERVIEW_PRESETS,
    default: '7d',
    description: '7d: hôm nay và 6 ngày trước; month: từ ngày 1 của tháng này',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(OVERVIEW_PRESETS)
  preset?: OverviewPreset;

  @ApiPropertyOptional({ description: 'Bắt buộc với preset=custom (yyyy-mm-dd)' })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'Bắt buộc với preset=custom (yyyy-mm-dd), tính đến hết ngày' })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}

export class RevenuePointDto {
  @ApiProperty({ example: '26/11' })
  date: string;

  @ApiProperty()
  revenue: number;

  @ApiProperty({ description: 'Số đơn đặt trong ngày (mọi trạng thái hiển thị)' })
  orders: number;
}

export class OverviewStatusStatDto {
  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  method?: string;

  @ApiProperty()
  label: string;

  @ApiProperty()
  count: number;

  @ApiProperty({ description: 'Phần trăm, một chữ số thập phân' })
  percent: number;
}

export class TopSellingProductDto {
  @ApiProperty({ example: 'SP000001' })
  productId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  image: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Phân loại đã bán (dòng đơn cũ không ghi phân loại: null)' })
  variantId: string | null;

  @ApiPropertyOptional({ nullable: true, example: '50ml' })
  variantTitle: string | null;

  @ApiProperty()
  unitsSold: number;

  @ApiProperty()
  revenue: number;
}

/** Một PHÂN LOẠI đang bán còn 1..ngưỡng "sắp hết hàng" (Cài đặt); hết hàng không nằm trong danh sách này. */
export class LowStockProductDto {
  @ApiProperty({ description: 'Mã sản phẩm' })
  productId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true, description: 'Ảnh của phân loại, không có thì ảnh sản phẩm' })
  image: string | null;

  @ApiPropertyOptional({ nullable: true })
  variantId: string | null;

  @ApiPropertyOptional({ nullable: true, example: '15ml' })
  variantTitle: string | null;

  @ApiProperty({ description: 'Số còn bán được của phân loại' })
  stock: number;

  @ApiProperty()
  soldCount: number;
}

export class OverviewCustomerStatsDto {
  @ApiProperty()
  totalCustomers: number;

  @ApiProperty({ description: 'Khách đăng ký trong khoảng ngày' })
  newCustomers: number;

  @ApiProperty({ description: 'Khách có đơn trong khoảng ngày và đã có từ hai đơn trở lên' })
  returningCustomers: number;

  @ApiProperty({ description: 'Khách quay lại chia số khách có đơn trong khoảng ngày (%)' })
  returningRate: number;
}

export class OverviewRangeDto {
  @ApiProperty({ enum: OVERVIEW_PRESETS })
  preset: OverviewPreset;

  @ApiProperty({ example: '2026-11-20' })
  dateFrom: string;

  @ApiProperty({ example: '2026-11-26' })
  dateTo: string;
}

/** `GET /admin/overview` (dạng `AdminOverview` của frontend). */
export class AdminOverviewResponseDto {
  @ApiProperty({ description: 'Doanh thu: đơn không huỷ, không trả hàng, và đã thanh toán hoặc đang giao, đã giao' })
  totalRevenue: number;

  @ApiProperty({ description: 'Mọi đơn đặt trong khoảng ngày' })
  totalOrders: number;

  @ApiProperty()
  newCustomers: number;

  @ApiProperty()
  returningCustomers: number;

  @ApiProperty({ description: 'Số sản phẩm đã bán trong các đơn có doanh thu' })
  soldProducts: number;

  @ApiProperty({ description: 'Doanh thu chia số đơn có doanh thu' })
  averageOrderValue: number;

  @ApiProperty({ type: [RevenuePointDto] })
  revenueChart: RevenuePointDto[];

  @ApiProperty({ type: [OverviewStatusStatDto] })
  orderStatusStats: OverviewStatusStatDto[];

  @ApiProperty({ type: [OverviewStatusStatDto] })
  paymentMethodStats: OverviewStatusStatDto[];

  @ApiProperty({ type: [TopSellingProductDto] })
  topSellingProducts: TopSellingProductDto[];

  @ApiProperty({ type: [LowStockProductDto] })
  lowStockProducts: LowStockProductDto[];

  @ApiProperty({ type: OverviewCustomerStatsDto })
  customerStats: OverviewCustomerStatsDto;

  @ApiProperty({ type: OverviewRangeDto })
  range: OverviewRangeDto;

  @ApiProperty({
    type: [String],
    description: 'Nguồn không trả lời kịp (catalog, user-access); phần tương ứng để số 0 hoặc rỗng',
  })
  unavailable: string[];
}

/** `GET /staff/overview`. */
export class StaffOverviewOrdersDto {
  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'Chờ thanh toán và chờ xác nhận' })
  pending: number;

  @ApiProperty({ description: 'Đã xác nhận' })
  processing: number;

  @ApiProperty()
  shipping: number;

  @ApiProperty()
  completed: number;

  @ApiProperty()
  cancelled: number;

  @ApiProperty()
  returned: number;
}

export class StaffOverviewCustomersDto {
  @ApiProperty()
  total: number;

  @ApiProperty()
  active: number;

  @ApiProperty()
  blocked: number;

  @ApiProperty()
  verified: number;

  @ApiProperty()
  unverified: number;
}

export class StaffOverviewResponseDto {
  @ApiProperty({ type: StaffOverviewOrdersDto })
  orders: StaffOverviewOrdersDto;

  @ApiProperty({ type: StaffOverviewCustomersDto })
  customers: StaffOverviewCustomersDto;

  @ApiProperty({ type: [String] })
  unavailable: string[];
}
