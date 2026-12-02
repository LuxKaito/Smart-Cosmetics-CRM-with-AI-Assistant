import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from './product.entity';

/**
 * Một sản phẩm không có hai biến thể trùng tên (bỏ qua hoa thường, khoảng trắng hai đầu). Chỉ mục trên biểu thức
 * `lower(btrim(title))` thì TypeORM synchronize không tạo được (tài liệu TypeORM "Indexes > Disabling synchronization"):
 * khai tên ở đây với `synchronize: false` để synchronize không xoá nó, còn câu tạo (`CREATE UNIQUE INDEX IF NOT EXISTS`)
 * nằm trong lệnh nạp dữ liệu mẫu `tools/seed/catalog-products.js` (npx nx run catalog:seed).
 */
export const VARIANT_TITLE_INDEX = 'UQ_product_variants_product_title';

@Entity({ name: 'product_variants' })
@Index(VARIANT_TITLE_INDEX, { synchronize: false })
export class ProductVariant extends BaseEntity {
  @Index()
  @Column({ type: 'bigint' })
  productId: string;

  @ManyToOne(() => Product, (product) => product.variants, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  /** Ví dụ "88ml" hoặc "SH01 Treasure Pond / 6g". */
  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  sku: string | null;

  @Column({ type: 'int', nullable: true })
  salePrice: number | null;

  @Column({ type: 'int', nullable: true })
  originalPrice: number | null;

  @Column({ type: 'int', default: 0 })
  stockQuantity: number;

  /**
   * "Đang bán": false với hàng tặng, tester, mã chưa có giá (dữ liệu nguồn ghi "KHÔNG BÁN", giá 0đ/1đ). Biến thể không
   * bán vẫn hiện ở trang sản phẩm (nhãn "Không bán") nhưng không vào giỏ, không đặt, không giữ hàng, không làm nguồn giá.
   */
  @Column({ type: 'boolean', default: true })
  isSellable: boolean;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageUrl: string | null;
}
