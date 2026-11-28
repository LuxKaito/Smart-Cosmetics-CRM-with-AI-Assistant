import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { User } from './user.entity';

/** Địa chỉ giao hàng. Chỉ mục duy nhất có điều kiện bảo đảm mỗi người dùng có tối đa một địa chỉ mặc định. */
@Entity({ name: 'shipping_addresses' })
@Index('uq_shipping_addresses_default', ['userId'], { unique: true, where: '"is_default" = true' })
export class ShippingAddress extends BaseEntity {
  @Index('idx_shipping_addresses_user')
  @Column({ type: 'bigint' })
  userId: string;

  @ManyToOne(() => User, (user) => user.shippingAddresses, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  label: string;

  @Column({ type: 'varchar', length: 120 })
  fullName: string;

  @Column({ type: 'varchar', length: 32 })
  phone: string;

  @Column({ type: 'varchar', length: 120 })
  province: string;

  @Column({ type: 'varchar', length: 120 })
  district: string;

  @Column({ type: 'varchar', length: 120 })
  ward: string;

  @Column({ type: 'varchar', length: 240 })
  addressLine: string;

  @Column({ type: 'boolean', default: false })
  isDefault: boolean;
}
