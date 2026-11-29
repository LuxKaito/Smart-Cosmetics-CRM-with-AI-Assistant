import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from '../../product/entities/product.entity';
import { FlashSale } from './flash-sale.entity';

/**
 * Một sản phẩm trong một đợt flash sale (quy tắc 2). `sold` do máy chủ tự đếm: tăng trong transaction giữ hàng,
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
