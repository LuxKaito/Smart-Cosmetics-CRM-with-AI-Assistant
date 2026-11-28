import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { User } from './user.entity';

/**
 * Mã xác thực email dùng một lần. Chỉ lưu băm SHA-256 của mã: ai đọc được database cũng không dựng lại được
 * liên kết xác thực. Mã gốc chỉ nằm trong thư gửi cho người dùng.
 */
@Entity({ name: 'email_verification_tokens' })
export class EmailVerificationToken extends BaseEntity {
  @Index('idx_email_verification_tokens_user')
  @Column({ type: 'bigint' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 64, unique: true })
  tokenHash: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;
}
