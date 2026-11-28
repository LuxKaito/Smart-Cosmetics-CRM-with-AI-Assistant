import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Cart } from './cart.entity';

@Entity({ name: 'cart_items' })
@Index('uq_cart_items_cart_product', ['cartId', 'productCode'], { unique: true })
export class CartItem extends BaseEntity {
  @Column({ type: 'bigint' })
  cartId: string;

  @ManyToOne(() => Cart, (cart) => cart.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cart_id' })
  cart: Cart;

  /** Mã sản phẩm (SP000001) bên catalog; không có khoá ngoại vì khác database. */
  @Column({ type: 'varchar', length: 16 })
  productCode: string;

  /** Để dành cho biến thể sản phẩm; frontend hiện chưa gửi nên luôn null. */
  @Column({ type: 'bigint', nullable: true })
  variantId: string | null;

  @Column({ type: 'int' })
  quantity: number;

  /** Giá, tên, ảnh chụp lại mỗi lần thêm hoặc sửa số lượng; tiền luôn được tính lại từ catalog khi thanh toán. */
  @Column({ type: 'int' })
  priceSnapshot: number;

  @Column({ type: 'varchar', length: 500 })
  nameSnapshot: string;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageSnapshot: string | null;
}
