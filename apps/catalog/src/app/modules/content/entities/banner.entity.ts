import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { BannerPosition } from '../utils/banner-slots';

/**
 * Hình ảnh của một ô trên trang chủ (BANNER_SLOTS trong utils/banner-slots.ts): băng chuyền chính (HERO), ô ưu đãi
 * (PROMO), thẻ "Có gì HOT?" (HOT), ảnh từng tab "Top bán chạy" (BESTSELLER), dải thương hiệu (BRAND).
 */
@Entity({ name: 'banners' })
@Index(['position', 'isActive', 'sortOrder'])
export class Banner extends BaseEntity {
  @Column({ type: 'varchar', length: 255, default: '' })
  title: string;

  @Column({ type: 'varchar', length: 1000 })
  imageUrl: string;

  /** Mã tệp do dịch vụ media trả về khi ảnh được tải lên; rỗng với ảnh tĩnh của frontend. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  publicId: string | null;

  /**
   * Ảnh cho điện thoại (màn ≤ 720px), hiện ở ô BESTSELLER; null thì dùng `imageUrl`. Cột thêm sau: production (tắt
   * synchronize) được BannerService thêm lúc khởi động (`ADD COLUMN IF NOT EXISTS`, cùng kiểu cột này).
   */
  @Column({ type: 'varchar', length: 1000, nullable: true })
  mobileImageUrl: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  linkUrl: string | null;

  @Column({ type: 'varchar', length: 16 })
  position: BannerPosition;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  /** Bắt đầu hiện (gồm mốc này); null là không giới hạn, như banner cũ. */
  @Column({ type: 'timestamptz', nullable: true })
  startsAt: Date | null;

  /** Thôi hiện từ mốc này; null là không giới hạn. */
  @Column({ type: 'timestamptz', nullable: true })
  endsAt: Date | null;

  /** Dòng chữ nhỏ trên thẻ HOT; trống thì frontend dùng tên danh mục cha. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  caption: string | null;
}
