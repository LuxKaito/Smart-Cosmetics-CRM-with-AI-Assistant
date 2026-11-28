import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { BaseEntity } from '@common/utils/base.entity';
import { Order } from './order.entity';

/** Người đổi trạng thái khi không phải khách hay nhân viên (tác vụ định kỳ, webhook, saga). */
export const SYSTEM_ACTOR = 'SYSTEM';

/** Mỗi lần đơn đổi trạng thái ghi một dòng, trong cùng transaction với việc đổi. */
@Entity({ name: 'order_status_history' })
export class OrderStatusHistory extends BaseEntity {
  @Index()
  @Column({ type: 'bigint' })
  orderId: string;

  @ManyToOne(() => Order, (order) => order.statusHistory, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ type: 'varchar', length: 24 })
  status: ORDER_STATUS;

  /** Mã khách hàng, id nhân viên hoặc SYSTEM. */
  @Column({ type: 'varchar', length: 64 })
  changedBy: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  reason: string | null;
}
