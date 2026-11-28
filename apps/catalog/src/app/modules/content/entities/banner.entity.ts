import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { BannerPosition } from '../utils/content-input.util';

/** Hình ảnh hiển thị trên trang chủ: băng chuyền chính (HERO), ô khuyến mãi (PROMO), dải thương hiệu (BRAND). */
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

  @Column({ type: 'varchar', length: 1000, nullable: true })
  linkUrl: string | null;

  @Column({ type: 'varchar', length: 16 })
  position: BannerPosition;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
