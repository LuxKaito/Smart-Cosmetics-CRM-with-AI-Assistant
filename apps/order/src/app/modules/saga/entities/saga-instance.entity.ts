import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { SAGA_STATUS, SagaStepState } from '@common/saga-orchestration/saga.types';
import { BaseEntity } from '@common/utils/base.entity';
import { Order } from '../../order/entities/order.entity';

/** Loại saga của dịch vụ order (mục 6.5 và 6.6 của tài liệu thiết kế). */
export enum SAGA_TYPE {
  ORDER_PLACE = 'ORDER_PLACE',
  ORDER_CONFIRM = 'ORDER_CONFIRM',
  ORDER_CANCEL = 'ORDER_CANCEL',
}

/** Một lần chạy saga: loại, bước hiện tại, trạng thái từng bước, lỗi. Tác vụ khôi phục quét theo (status, updated_at). */
@Entity({ name: 'saga_instances' })
@Index(['status', 'updatedAt'])
export class SagaInstance extends BaseEntity {
  @Column({ type: 'varchar', length: 32 })
  sagaType: string;

  @Index()
  @Column({ type: 'bigint', nullable: true })
  orderId: string | null;

  @ManyToOne(() => Order, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order | null;

  @Column({ type: 'varchar', length: 16 })
  status: SAGA_STATUS;

  @Column({ type: 'int', default: 0 })
  currentStep: number;

  /** Tên, trạng thái, lỗi, thời điểm của từng bước. */
  @Column({ type: 'jsonb' })
  steps: SagaStepState[];

  /** Dữ liệu các bước cần; phải đủ để chạy tiếp sau khi dịch vụ khởi động lại. */
  @Column({ type: 'jsonb' })
  context: Record<string, unknown>;

  @Column({ type: 'text', nullable: true })
  error: string | null;
}
