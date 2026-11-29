import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from '../../product/entities/product.entity';
import { FlashSale } from './flash-sale.entity';

/**
 * Một sản phẩm trong một đợt flash sale (quy tắc 2), gắn với MỘT biến thể (`variantId`): chỉ mua đúng biến thể đó mới
 * được giá flash và trừ suất. Một sản phẩm vẫn chỉ có tối đa một dòng mỗi đợt. `sold` do máy chủ tự đếm: tăng trong transaction giữ hàng,
 * giảm khi trả hàng giữ (đơn huỷ, hết hạn thanh toán), không đổi khi chốt đơn đã giao.
 *
 * Ràng buộc `sold` trong khoảng 0..quota nằm ngay ở database: dù một câu lệnh nào đó viết sai điều kiện thì cũng không
 * bán quá suất.
 */
@Entity({ name: 'flash_sale_items' })
@Index(['flashSaleId', 'productId'], { unique: true })
@Check(`"sold" >= 0 AND "sold" <= "quota"`)
@Check(`"flash_price" > 0 AND "quota" > 0 AND "per_order_limit" > 0`)
export class FlashSaleItem extends BaseEntity {
  @Column({ type: 'bigint' })
  flashSaleId: string;

  @ManyToOne(() => FlashSale, (sale) => sale.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'flash_sale_id' })
  flashSale: FlashSale;

  @Index()
  @Column({ type: 'bigint' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  /**
   * Biến thể được gắn suất. Cột thêm sau nên còn null ở dòng cũ cho tới khi chạy `tools/seed/variants-backfill.js`;
   * null nghĩa là biến thể mặc định (biến thể đầu tiên theo id). Không đặt khoá ngoại: xoá biến thể đang có suất bị chặn
   * bằng VARIANT_IN_USE, dòng của đợt đã kết thúc giữ nguyên làm dấu vết.
   */
  @Column({ type: 'bigint', nullable: true })
  variantId: string | null;

  /** Giá flash, đơn vị đồng; chỉ áp khi còn thấp hơn giá bán thường hiện tại (quy tắc 8). */
  @Column({ type: 'int' })
  flashPrice: number;

  /** Tổng số suất của dòng, 1–10.000. */
  @Column({ type: 'int' })
  quota: number;

  /** Số suất đã giữ hoặc đã bán. */
  @Column({ type: 'int', default: 0 })
  sold: number;

  /** Số lượng tối đa được mua giá flash trong một đơn (1–quota). */
  @Column({ type: 'int', default: 2 })
  perOrderLimit: number;

  /** Thứ tự hiển thị trong đợt (thứ tự quản trị nhập). */
  @Column({ type: 'int', default: 0 })
  sortOrder: number;
}
