import { Column, Entity, Index, JoinColumn, OneToOne } from 'typeorm';
import { PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { BaseEntity } from '@common/utils/base.entity';
import { Order } from '../../order/entities/order.entity';

/**
 * Vòng đời của YÊU CẦU thanh toán. Khác với orders.payment_status (thứ khách và nhân viên thấy):
 * ví dụ hết hạn chuyển khoản thì ở đây là EXPIRED còn trên đơn là FAILED.
 */
export enum PAYMENT_RECORD_STATUS {
  PENDING = 'PENDING',
  PAID = 'PAID',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
}

@Entity({ name: 'payments' })
@Index(['status', 'dueAt'])
export class Payment extends BaseEntity {
  @Column({ type: 'bigint', unique: true })
  orderId: string;

  @OneToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({ type: 'varchar', length: 16 })
  method: PAYMENT_METHOD;

  /** Số tiền phải trả. */
  @Column({ type: 'int' })
  amount: number;

  /** Tổng các khoản đã nhận (khách có thể chuyển thiếu rồi bù). */
  @Column({ type: 'int', default: 0 })
  paidAmount: number;

  @Column({ type: 'varchar', length: 16, default: PAYMENT_RECORD_STATUS.PENDING })
  status: PAYMENT_RECORD_STATUS;

  /** Nội dung chuyển khoản, bằng mã đơn. Webhook SePay tìm thanh toán theo cột này. */
  @Column({ type: 'varchar', length: 32, unique: true })
  transferContent: string;

  /** Ảnh QR cho số tiền ban đầu; số còn thiếu được tính lại khi đọc. null với COD. */
  @Column({ type: 'varchar', length: 1000, nullable: true })
  qrUrl: string | null;

  /** Hạn chuyển khoản; null với COD. */
  @Column({ type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;
}
