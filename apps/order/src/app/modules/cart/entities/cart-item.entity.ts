import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Cart } from './cart.entity';

/**
 * Một dòng giỏ = một biến thể của một sản phẩm. Chỉ mục duy nhất (cart_id, product_code, variant_id) cho phép hai biến
 * thể của cùng sản phẩm là hai dòng. Đổi tên chỉ mục (thay `uq_cart_items_cart_product`) để TypeORM synchronize xoá chỉ mục
 * cũ rồi tạo chỉ mục mới; dòng có sẵn đã duy nhất theo (giỏ, sản phẩm) nên không vi phạm chỉ mục mới. PostgreSQL coi các
 * NULL là khác nhau: dòng cũ chưa mang biến thể (variant_id null) được CartService coi là dòng của biến thể mặc định và
 * được ghi variant_id ở lần sửa kế tiếp; `tools/seed/variants-backfill.js` điền nốt (gộp nếu trùng).
 */
@Entity({ name: 'cart_items' })
@Index('uq_cart_items_cart_product_variant', ['cartId', 'productCode', 'variantId'], { unique: true })
export class CartItem extends BaseEntity {
  @Column({ type: 'bigint' })
  cartId: string;

  @ManyToOne(() => Cart, (cart) => cart.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cart_id' })
  cart: Cart;

  /** Mã sản phẩm (SP000001) bên catalog; không có khoá ngoại vì khác database. */
  @Column({ type: 'varchar', length: 16 })
  productCode: string;

  /** Biến thể (khoá bên catalog); null ở dòng cũ = biến thể mặc định của sản phẩm. */
  @Column({ type: 'bigint', nullable: true })
  variantId: string | null;

  /** Tên biến thể lúc bỏ vào giỏ ("50ml"), để giỏ vẫn hiện "Phân loại" khi catalog không trả lời. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  variantTitleSnapshot: string | null;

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
