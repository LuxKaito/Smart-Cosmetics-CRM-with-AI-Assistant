import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from './product.entity';

@Entity({ name: 'product_images' })
export class ProductImage extends BaseEntity {
  @Index()
  @Column({ type: 'bigint' })
  productId: string;

  @ManyToOne(() => Product, (product) => product.images, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ type: 'varchar', length: 1000 })
  url: string;

  /** Mã tệp do media lưu trên R2 (`<thư mục>/<tên>.<đuôi>`); rỗng với ảnh lấy từ nguồn ngoài. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  publicId: string | null;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @Column({ type: 'boolean', default: false })
  isPrimary: boolean;
}
