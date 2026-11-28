import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../product/product.dto';

/** Thân của `POST /reviews/products/:productId`. */
export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

/** Tham số của `GET /reviews/products/:productId`. Frontend hiện không gửi gì, khi đó trả 100 đánh giá mới nhất. */
export class ReviewListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** Một đánh giá hiện công khai: chỉ có tên người đánh giá, không có email (mục 6.7 của tài liệu thiết kế). */
export class ReviewResponseDto {
  @ApiProperty({ description: 'Khoá chính của đánh giá, dạng chuỗi' })
  _id: string;

  @ApiProperty()
  userName: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  rating: number;

  @ApiProperty()
  comment: string;

  @ApiProperty({ description: 'Người đánh giá đã nhận sản phẩm này qua một đơn đã giao' })
  verifiedPurchase: boolean;

  @ApiProperty({ description: 'ISO 8601' })
  createdAt: string;
}

export type ReviewIneligibleReason =
  'AUTH_REQUIRED' | 'CUSTOMER_REQUIRED' | 'REVIEW_ALREADY_EXISTS' | 'REVIEW_PURCHASE_REQUIRED';

export class ReviewEligibilityDto {
  @ApiProperty()
  canReview: boolean;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['AUTH_REQUIRED', 'CUSTOMER_REQUIRED', 'REVIEW_ALREADY_EXISTS', 'REVIEW_PURCHASE_REQUIRED'],
    description: 'Lý do chưa được đánh giá; null khi được đánh giá',
  })
  reason: ReviewIneligibleReason | null;
}

export class ReviewSummaryDto {
  @ApiProperty({ description: 'Điểm trung bình, làm tròn một chữ số thập phân' })
  rating: number;

  @ApiProperty()
  reviewCount: number;
}

export class ReviewListResponseDto {
  @ApiProperty({ type: [ReviewResponseDto] })
  items: ReviewResponseDto[];

  @ApiProperty({ type: ReviewEligibilityDto, description: 'Người đang xem có được viết đánh giá không' })
  eligibility: ReviewEligibilityDto;

  @ApiProperty({ type: ReviewSummaryDto })
  summary: ReviewSummaryDto;

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;
}

export class CreateReviewResponseDto {
  @ApiProperty({ type: ReviewResponseDto })
  review: ReviewResponseDto;

  @ApiProperty({ type: ReviewSummaryDto, description: 'Điểm và số lượt đánh giá mới của sản phẩm' })
  summary: ReviewSummaryDto;
}
