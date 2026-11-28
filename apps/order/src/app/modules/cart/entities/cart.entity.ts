import { Column, Entity, Index, OneToMany } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { CartItem } from './cart-item.entity';

export enum CART_STATUS {
  ACTIVE = 'active',
  /** Đã thành đơn hàng, hoặc giỏ tạm đã gộp vào giỏ của tài khoản. */
  CONVERTED = 'converted',
  /** Giỏ tạm quá hạn. */
  ABANDONED = 'abandoned',
}

/**
 * Giỏ hàng. Khách đã đăng nhập: gắn với `customerCode`. Khách vãng lai: gắn với băm của cookie cart_token.
 * Hai chỉ mục duy nhất có điều kiện bảo đảm mỗi chủ chỉ có một giỏ đang hoạt động.
 */
@Entity({ name: 'carts' })
@Index('uq_carts_active_customer', ['customerCode'], {
  unique: true,
  where: `"status" = 'active' AND "customer_code" IS NOT NULL`,
})
@Index('uq_carts_active_token', ['cartTokenHash'], {
  unique: true,
  where: `"status" = 'active' AND "cart_token_hash" IS NOT NULL`,
})
export class Cart extends BaseEntity {
  /** Mã khách hàng (KH0001) bên user-access; null với khách vãng lai. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  customerCode: string | null;

  /** SHA-256 của cookie cart_token; không bao giờ lưu giá trị gốc. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  cartTokenHash: string | null;

  @Column({ type: 'varchar', length: 16, default: CART_STATUS.ACTIVE })
  status: CART_STATUS;

  /** Chỉ giỏ tạm mới có hạn. */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @OneToMany(() => CartItem, (item) => item.cart)
  items: CartItem[];
}
