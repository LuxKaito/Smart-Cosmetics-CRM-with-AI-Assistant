import { Check, Column, Entity, Index, OneToMany } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { FlashSaleItem } from './flash-sale-item.entity';

/**
 * Một đợt flash sale (quy tắc 1 của kế hoạch flash sale). Trạng thái không lưu mà suy ra theo giờ máy chủ
 * (`flashSaleStatus`): UPCOMING, ACTIVE, ENDED, hoặc STOPPED khi quản trị đã dừng (`isActive` = false).
 */
@Entity({ name: 'flash_sales' })
@Check(`"ends_at" > "starts_at"`)
// Nạp bộ nhớ đệm và tìm đợt hiện tại: các đợt chưa dừng, chưa kết thúc.
@Index(['isActive', 'endsAt'])
export class FlashSale extends BaseEntity {
  /** Mã hiển thị và dùng trong đường dẫn quản trị, ví dụ FS-20261129-01. */
  @Column({ type: 'varchar', length: 32, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'timestamptz' })
  startsAt: Date;

  @Column({ type: 'timestamptz' })
  endsAt: Date;

  /** false = quản trị đã bấm "Dừng ngay"; không bật lại được (dừng rồi thì tạo đợt mới). */
  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @OneToMany(() => FlashSaleItem, (item) => item.flashSale)
  items: FlashSaleItem[];
}
