import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { User } from './user.entity';

/**
 * Mã đặt lại mật khẩu dùng một lần (Quên mật khẩu). Giống mã xác thực email: chỉ lưu băm SHA-256, mã gốc chỉ nằm trong
 * liên kết gửi qua thư. Các dòng của một người dùng cũng là sổ đếm số lần gửi thư (giới hạn theo email).
 */
@Entity({ name: 'password_reset_tokens' })
export class PasswordResetToken extends BaseEntity {
  @Index('idx_password_reset_tokens_user')
  @Column({ type: 'bigint' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** Lúc mã được dùng, hoặc lúc bị vô hiệu vì đã có mã mới hơn. */
  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;
}
