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

  /** Biến thể đã đặt (khoá bên catalog); null với đơn đặt trước khi bán theo biến thể. */
  @Column({ type: 'bigint', nullable: true })
  variantId: string | null;

  /** Tên biến thể lúc đặt ("50ml"), để cửa hàng biết giao đúng loại; null với đơn cũ. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  variantTitle: string | null;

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

  /**
   * Dòng flash sale (khoá bên catalog) mà dòng này được hưởng giá; null khi tính giá thường. Chỉ để hiện nhãn
   * "Flash sale" trên đơn: suất được trả theo bản ghi giữ hàng bên catalog, không theo cột này.
   */
  @Column({ type: 'varchar', length: 20, nullable: true })
  flashSaleItemId: string | null;
}
