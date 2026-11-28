import { Column, Entity, Index } from 'typeorm';
import { VoucherDiscountType } from '@common/interfaces/gateway/voucher/voucher.dto';
import { BaseEntity } from '@common/utils/base.entity';

@Entity({ name: 'vouchers' })
export class Voucher extends BaseEntity {
  /** Viết hoa, duy nhất. */
  @Column({ type: 'varchar', length: 64, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', length: 16 })
  discountType: VoucherDiscountType;

  /** Phần trăm (1–100) hoặc số tiền cố định tính bằng đồng. */
  @Column({ type: 'int' })
  discountValue: number;

  @Column({ type: 'int', default: 0 })
  minOrderValue: number;

  /** Mức giảm tối đa của loại phần trăm; null = không có trần. */
  @Column({ type: 'int', nullable: true })
  maxDiscount: number | null;

  @Column({ type: 'timestamptz' })
  startDate: Date;

  @Column({ type: 'timestamptz' })
  endDate: Date;

  /** 0 = không giới hạn. */
  @Column({ type: 'int', default: 0 })
  usageLimit: number;

  /**
   * Dẫn xuất từ voucher_redemptions để kiểm hạn mức bằng một câu lệnh có điều kiện (mục 7.2 của thiết kế).
   * Chỉ tăng, giảm trong cùng transaction với lượt dùng.
   */
  @Column({ type: 'int', default: 0 })
  usedCount: number;

  /** Số lần mỗi khách được dùng; 0 = không giới hạn. */
  @Column({ type: 'int', default: 1 })
  perUserLimit: number;

  /** false = đã ngừng (xoá mềm). */
  @Index()
  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
