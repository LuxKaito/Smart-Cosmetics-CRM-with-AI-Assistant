import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In } from 'typeorm';
import {
  SAGA_STATUS,
  SagaCreateInput,
  SagaInstanceState,
  SagaStore,
  SagaTransaction,
  SagaUpdate,
} from '@common/saga-orchestration/saga.types';
import { runInTransaction } from '../../../common/transaction.util';
import { SagaInstance } from '../entities/saga-instance.entity';

const toState = (row: SagaInstance): SagaInstanceState => ({
  id: row.id,
  type: row.sagaType,
  reference: row.orderId,
  status: row.status,
  currentStep: row.currentStep,
  steps: row.steps,
  context: row.context,
  error: row.error,
  updatedAt: row.updatedAt,
});

/**
 * Lưu saga vào bảng saga_instances của order_db (khoá học lưu bằng Mongoose).
 * `transaction` mà bộ điều phối chuyển tới chính là EntityManager của transaction đang mở ở bước saga,
 * nhờ đó dòng saga được ghi cùng transaction với dữ liệu đơn hàng (mục 7.7 của tài liệu thiết kế).
 */
@Injectable()
export class TypeOrmSagaStore implements SagaStore {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private manager(transaction?: SagaTransaction): EntityManager {
    return (transaction as EntityManager | undefined) ?? this.dataSource.manager;
  }

  async create<TContext>(
    input: SagaCreateInput<TContext>,
    transaction?: SagaTransaction,
  ): Promise<SagaInstanceState<TContext>> {
    const manager = this.manager(transaction);
    const row = await manager.save(
      SagaInstance,
      manager.create(SagaInstance, {
        sagaType: input.type,
        orderId: input.reference,
        status: input.status,
        currentStep: input.currentStep,
        steps: input.steps,
        context: input.context as Record<string, unknown>,
        error: null,
      }),
    );
    return toState(row) as SagaInstanceState<TContext>;
  }

  async update<TContext>(id: string, changes: SagaUpdate<TContext>, transaction?: SagaTransaction): Promise<void> {
    const values: Partial<SagaInstance> = {};
    if (changes.status !== undefined) values.status = changes.status;
    if (changes.currentStep !== undefined) values.currentStep = changes.currentStep;
    if (changes.steps !== undefined) values.steps = changes.steps;
    if (changes.context !== undefined) values.context = changes.context as Record<string, unknown>;
    if (changes.error !== undefined) values.error = changes.error;
    // Mỗi lần ghi cũng làm mới updated_at: đó là dấu "saga này còn đang được xử lý" mà tác vụ khôi phục dựa vào.
    await this.manager(transaction)
      .createQueryBuilder()
      .update(SagaInstance)
      .set(values as never)
      .where('id = :id', { id })
      .execute();
  }

  /**
   * Nhận các saga dang dở. `FOR UPDATE SKIP LOCKED` cùng việc làm mới updated_at trong một transaction bảo đảm
   * hai tiến trình (hoặc hai lượt quét chồng nhau) không cùng nhận một saga.
   */
  claimStale(staleBefore: Date, limit: number): Promise<SagaInstanceState[]> {
    return runInTransaction(this.dataSource, async (manager) => {
      const rows = await manager
        .createQueryBuilder(SagaInstance, 's')
        .where('s.status IN (:...statuses)', { statuses: [SAGA_STATUS.RUNNING, SAGA_STATUS.COMPENSATING] })
        .andWhere('s.updatedAt < :staleBefore', { staleBefore })
        .orderBy('s.updatedAt', 'ASC')
        .limit(limit)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();
      if (rows.length === 0) return [];

      await manager
        .createQueryBuilder()
        .update(SagaInstance)
        .set({ updatedAt: () => 'now()' })
        .where({ id: In(rows.map((row) => row.id)) })
        .execute();
      return rows.map(toState);
    });
  }
}
