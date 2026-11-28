import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Voucher } from './voucher.entity';

/** Ví voucher: voucher mà khách đã lưu. Chỉ voucher trong ví mới áp dụng được khi thanh toán. */
@Entity({ name: 'customer_vouchers' })
@Index('uq_customer_vouchers_customer_voucher', ['customerCode', 'voucherId'], { unique: true })
export class CustomerVoucher extends BaseEntity {
  @Column({ type: 'varchar', length: 16 })
  customerCode: string;

  @Column({ type: 'bigint' })
  voucherId: string;

  @ManyToOne(() => Voucher, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'voucher_id' })
  voucher: Voucher;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  savedAt: Date;
}
