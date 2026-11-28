import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from '../../product/entities/product.entity';

/**
 * Đánh giá của khách cho một sản phẩm (mục 6.7, 7.4 của tài liệu thiết kế). Mỗi khách chỉ có một đánh giá cho một
 * sản phẩm: ràng buộc duy nhất (product_id, customer_code).
 */
@Entity({ name: 'reviews' })
@Index(['productId', 'customerCode'], { unique: true })
@Index(['productId', 'createdAt'])
@Check('reviews_rating_range', 'rating BETWEEN 1 AND 5')
export class Review extends BaseEntity {
  @Column({ type: 'bigint' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  /** Mã khách (KH…) bên dịch vụ user-access; không có khoá ngoại vì khác database. */
  @Column({ type: 'varchar', length: 32 })
  customerCode: string;

  /** Mã đơn đã giao chứng minh việc mua hàng; rỗng khi dịch vụ order xác nhận đã mua nhưng không trả mã đơn. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  orderCode: string | null;

  /** Tên hiển thị của khách lúc gửi đánh giá. Không lưu email. */
  @Column({ type: 'varchar', length: 160 })
  customerName: string;

  @Column({ type: 'smallint' })
  rating: number;

  @Column({ type: 'text', default: '' })
  comment: string;

  @Column({ type: 'boolean', default: true })
  verifiedPurchase: boolean;
}
