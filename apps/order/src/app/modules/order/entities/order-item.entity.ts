import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Order } from './order.entity';

@Entity({ name: 'order_items' })
export class OrderItem extends BaseEntity {
  @Index()
  @Column({ type: 'bigint' })
  orderId: string;

  @ManyToOne(() => Order, (order) => order.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  /** Mã sản phẩm bên catalog. */
  @Index()
  @Column({ type: 'varchar', length: 16 })
  productCode: string;

  @Column({ type: 'varchar', length: 500 })
  nameSnapshot: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageSnapshot: string | null;

  @Column({ type: 'int' })
  quantity: number;

  /** Giá bán lúc đặt. */
  @Column({ type: 'int' })
  unitPrice: number;

  /** Giá gốc lúc đặt; không nhỏ hơn giá bán. */
  @Column({ type: 'int' })
  originalUnitPrice: number;

  @Column({ type: 'int' })
  lineTotal: number;
}
