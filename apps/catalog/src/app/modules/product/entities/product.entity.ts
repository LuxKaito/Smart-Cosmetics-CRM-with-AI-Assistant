import { Column, Entity, Index, JoinColumn, JoinTable, ManyToMany, ManyToOne, OneToMany } from 'typeorm';
import { VARIANT_LABEL_MAX_LENGTH } from '@common/constants/variant-label.constant';
import { BaseEntity } from '@common/utils/base.entity';
import { Brand } from './brand.entity';
import { Category } from './category.entity';
import { ProductImage } from './product-image.entity';
import { ProductVariant } from './product-variant.entity';
import { SkinType } from './skin-type.entity';

/** PostgreSQL trả `numeric` dưới dạng chuỗi để không mất độ chính xác; điểm đánh giá chỉ có 2 chữ số thập phân nên đổi sang số. */
const numericToNumber = {
  to: (value: number | null) => value,
  from: (value: string | null) => (value === null ? 0 : Number(value)),
};

@Entity({ name: 'products' })
@Index(['categoryId', 'isActive', 'salePrice'])
export class Product extends BaseEntity {
  /** Mã dùng chung giữa các dịch vụ và chatbot, ví dụ SP000001. */
  @Column({ type: 'varchar', length: 16, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  nameEn: string | null;

  @Column({ type: 'varchar', length: 300, unique: true })
  slug: string;

  @Column({ type: 'varchar', length: 80, nullable: true })
  sku: string | null;

  @Index()
  @Column({ type: 'bigint', nullable: true })
  brandId: string | null;

  @ManyToOne(() => Brand, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'brand_id' })
  brand: Brand | null;

  @Column({ type: 'bigint', nullable: true })
  categoryId: string | null;

  @ManyToOne(() => Category, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'category_id' })
  category: Category | null;

  /** Giá bán, đơn vị đồng. */
  @Column({ type: 'int' })
  salePrice: number;

  @Column({ type: 'int', nullable: true })
  originalPrice: number | null;

  /** Số lượng còn bán được (đã trừ phần đang giữ cho đơn). */
  @Column({ type: 'int', default: 0 })
  stockQuantity: number;

  /** Số lượng đang giữ cho các đơn chưa giao xong. */
  @Column({ type: 'int', default: 0 })
  reservedQuantity: number;

  @Index()
  @Column({ type: 'int', default: 0 })
  soldCount: number;

  @Column({ type: 'numeric', precision: 3, scale: 2, default: 0, transformer: numericToNumber })
  ratingAvg: number;

  @Column({ type: 'int', default: 0 })
  reviewCount: number;

  /**
   * Số đã bán trước khi cửa hàng bán trên web (dữ liệu nguồn nhập vào). `soldCount` = số này + số bán qua đơn hàng,
   * nên tính lại số đã bán từ đơn không làm mất phần lịch sử này.
   */
  @Column({ type: 'int', default: 0 })
  importedSoldCount: number;

  /** Điểm trung bình và số lượt đánh giá có từ trước (dữ liệu nguồn); gộp với đánh giá khách viết trên web. */
  @Column({ type: 'numeric', precision: 3, scale: 2, default: 0, transformer: numericToNumber })
  importedRatingAvg: number;

  @Column({ type: 'int', default: 0 })
  importedReviewCount: number;

  @Column({ type: 'varchar', length: 120, nullable: true })
  volume: string | null;

  /**
   * Nhãn phân loại hiện trước tên biến thể ("Dung tích: 15ml", "Màu sắc: Brick Red"): một nhãn của VARIANT_LABELS hoặc
   * hai nhãn ghép " / ". null = khách thấy "Phân loại". Quản trị chọn ở form sản phẩm; sản phẩm mẫu có sẵn nhãn trong
   * bộ dữ liệu (catalog:seed).
   */
  @Column({ type: 'varchar', length: VARIANT_LABEL_MAX_LENGTH, nullable: true })
  variantLabel: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  origin: string | null;

  @Column({ type: 'text', nullable: true })
  benefits: string | null;

  @Column({ type: 'text', nullable: true })
  shortDescription: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * Mô tả đầy đủ dạng HTML đã lọc (chữ xen ảnh minh hoạ), có sẵn trong bộ dữ liệu mẫu (catalog:seed); null khi chưa có.
   * Chỉ trang chi tiết dùng, nên `select: false`: danh sách, sự kiện sản phẩm, form quản trị không đọc (và sửa sản phẩm
   * không đụng tới) cột này; `ProductRepository` nạp riêng cho API chi tiết.
   */
  @Column({ type: 'text', nullable: true, select: false })
  descriptionHtml?: string | null;

  @Column({ type: 'text', nullable: true })
  ingredients: string | null;

  @Column({ type: 'text', nullable: true })
  usageInstructions: string | null;

  /** false = đã ẩn (xoá mềm). */
  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @ManyToMany(() => SkinType)
  @JoinTable({
    name: 'product_skin_types',
    joinColumn: { name: 'product_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'skin_type_id', referencedColumnName: 'id' },
  })
  skinTypes: SkinType[];

  @OneToMany(() => ProductImage, (image) => image.product)
  images: ProductImage[];

  @OneToMany(() => ProductVariant, (variant) => variant.product)
  variants: ProductVariant[];
}
