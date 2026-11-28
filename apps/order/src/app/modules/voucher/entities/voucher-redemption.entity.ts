import { Column, Entity, Index, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Order } from '../../order/entities/order.entity';
import { Voucher } from './voucher.entity';

/** Một lượt dùng voucher của một đơn. Đơn bị huỷ thì lượt được trả lại (`releasedAt` khác null), không xoá dòng. */
@Entity({ name: 'voucher_redemptions' })
@Index(['voucherId', 'customerCode'])
export class VoucherRedemption extends BaseEntity {
  @Column({ type: 'bigint' })
  voucherId: string;

  @ManyToOne(() => Voucher, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'voucher_id' })
  voucher: Voucher;

  /** Mỗi đơn dùng tối đa một voucher. */
  @Column({ type: 'bigint', unique: true })
  orderId: string;

  @OneToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ type: 'varchar', length: 16 })
  customerCode: string;

  @Column({ type: 'int' })
  discountAmount: number;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  redeemedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  releasedAt: Date | null;
}
