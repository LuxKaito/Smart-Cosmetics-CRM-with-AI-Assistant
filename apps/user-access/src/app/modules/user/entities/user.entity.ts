import { Column, Entity, JoinTable, ManyToMany, OneToMany } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { Role } from '../../role/entities/role.entity';
import { FavoriteProduct } from './favorite-product.entity';
import { ShippingAddress } from './shipping-address.entity';

/**
 * Hồ sơ người dùng. Mật khẩu và phiên đăng nhập nằm ở Keycloak; bảng này nối với Keycloak qua `keycloakUserId`.
 * Email luôn được lưu dạng chữ thường nên ràng buộc duy nhất không phân biệt hoa thường.
 */
@Entity({ name: 'users' })
export class User extends BaseEntity {
  @Column({ type: 'varchar', length: 64, unique: true })
  keycloakUserId: string;

  /** KH0001; chỉ khách hàng có, sinh từ sequence customer_code_seq. */
  @Column({ type: 'varchar', length: 16, unique: true, nullable: true })
  customerCode: string | null;

  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 1024, nullable: true })
  avatarUrl: string | null;

  /** sales, warehouse, support, marketing; chỉ tài khoản nội bộ dùng. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  department: string | null;

  @Column({ type: 'boolean', default: false })
  isBlocked: boolean;

  @Column({ type: 'boolean', default: false })
  emailVerified: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @ManyToMany(() => Role)
  @JoinTable({
    name: 'user_roles',
    joinColumn: { name: 'user_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'role_id', referencedColumnName: 'id' },
  })
  roles: Role[];

  @OneToMany(() => ShippingAddress, (address) => address.user)
  shippingAddresses: ShippingAddress[];

  @OneToMany(() => FavoriteProduct, (favorite) => favorite.user)
  favoriteProducts: FavoriteProduct[];
}
