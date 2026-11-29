import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from '../../product/entities/product.entity';

/**
 * Vòng đời của một bản ghi giữ hàng (mục 7.4 của tài liệu thiết kế). Chỉ đi một chiều từ RESERVED:
 * RESERVED -> COMMITTED khi đơn đã giao, RESERVED -> RELEASED khi đơn bị huỷ.
 */
export enum RESERVATION_STATUS {
  RESERVED = 'RESERVED',
  COMMITTED = 'COMMITTED',
  RELEASED = 'RELEASED',
}

/**
 * Số lượng một đơn đang giữ của một sản phẩm. Ràng buộc duy nhất (order_code, product_id) là thứ bảo đảm
 * một đơn không giữ hai lần cùng một sản phẩm, kể cả khi lời gọi giữ hàng bị gửi lặp.
 */
@Entity({ name: 'stock_reservations' })
@Index(['orderCode', 'productId'], { unique: true })
// Tra "khách này đã nhận sản phẩm này chưa" khi nhận đánh giá.
@Index(['customerCode', 'productId', 'status'])
export class StockReservation extends BaseEntity {
  @Index()
  @Column({ type: 'bigint' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  /** Mã đơn (DH…) bên dịch vụ order; không có khoá ngoại vì khác database. */
  @Column({ type: 'varchar', length: 32 })
  orderCode: string;

  /** Mã khách (KH…) bên dịch vụ user-access. */
  @Column({ type: 'varchar', length: 32 })
  customerCode: string;

  @Column({ type: 'int' })
  quantity: number;

  @Column({ type: 'varchar', length: 16, default: RESERVATION_STATUS.RESERVED })
  status: RESERVATION_STATUS;

  /**
   * Dòng flash sale đã trừ suất cho bản ghi này; null khi dòng tính giá thường. Không đặt khoá ngoại: đợt flash sale
   * chỉ xoá được khi chưa bán suất nào, và bản ghi giữ hàng cũ vẫn phải còn nguyên để làm dấu vết.
   */
  @Column({ type: 'bigint', nullable: true })
  flashSaleItemId: string | null;

  /** Số suất flash đã trừ (bằng `quantity` khi có `flashSaleItemId`, ngược lại 0); trả hàng giữ thì trả lại đúng số này. */
  @Column({ type: 'int', default: 0 })
  flashQuantity: number;
}
