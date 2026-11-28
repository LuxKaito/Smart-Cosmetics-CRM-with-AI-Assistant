import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Product } from './product.entity';

@Entity({ name: 'product_variants' })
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

  @Column({ type: 'varchar', length: 1000, nullable: true })
  imageUrl: string | null;
}
