import { CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { User } from './user.entity';

/** Sản phẩm yêu thích. Chỉ lưu mã SP; thông tin sản phẩm thuộc catalog, BFF lấy khi hiển thị. */
@Entity({ name: 'favorite_products' })
export class FavoriteProduct {
  @PrimaryColumn({ type: 'bigint' })
  userId: string;

  @PrimaryColumn({ type: 'varchar', length: 32 })
  productCode: string;

  @ManyToOne(() => User, (user) => user.favoriteProducts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
