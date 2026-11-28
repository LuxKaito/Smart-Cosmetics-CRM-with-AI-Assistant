import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BankTransferIssue, BankTransferStatus } from '@common/interfaces/gateway/payment/payment.dto';
import { BaseEntity } from '@common/utils/base.entity';
import { Payment } from './payment.entity';

/** PostgreSQL trả bigint dưới dạng chuỗi; số tiền một lần chuyển khoản luôn nằm trong khoảng số nguyên an toàn. */
const bigintToNumber = {
  to: (value: number) => value,
  from: (value: string | null) => (value === null ? 0 : Number(value)),
};

/** Một bản tin "có tiền vào" của SePay. Lưu mọi bản tin, kể cả bản tin không khớp đơn nào, để đối soát. */
@Entity({ name: 'bank_transfers' })
export class BankTransfer extends BaseEntity {
  /** Mã giao dịch của SePay. Ràng buộc duy nhất này là thứ chống ghi trùng khi SePay gửi lại. */
  @Column({ type: 'varchar', length: 64, unique: true })
  sepayId: string;

  /** null khi chưa khớp được thanh toán nào. */
  @Index()
  @Column({ type: 'bigint', nullable: true })
  paymentId: string | null;

  @ManyToOne(() => Payment, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'payment_id' })
  payment: Payment | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  gateway: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  accountNumber: string | null;

  @Column({ type: 'text', nullable: true })
  content: string | null;

  /** Mã thanh toán do SePay tự nhận diện trong nội dung (nếu bật). */
  @Column({ type: 'varchar', length: 64, nullable: true })
  code: string | null;

  /** in = tiền vào, out = tiền ra. */
  @Column({ type: 'varchar', length: 8 })
  transferType: string;

  @Column({ type: 'bigint', transformer: bigintToNumber })
  transferAmount: number;

  @Column({ type: 'varchar', length: 120, nullable: true })
  referenceCode: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  transactionDate: Date | null;

  @Index()
  @Column({ type: 'varchar', length: 16 })
  status: BankTransferStatus;

  /** Lý do cần đối soát; null khi khoản chuyển đã khớp gọn. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  issue: BankTransferIssue | null;

  /** Số tiền thừa (issue = OVERPAID) phải hoàn tay. */
  @Column({ type: 'int', default: 0 })
  excessAmount: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  resolvedBy: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  resolvedNote: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  /** Bản tin gốc. */
  @Column({ type: 'jsonb' })
  raw: Record<string, unknown>;
}
