import {
  SAGA_STATUS,
  SagaCreateInput,
  SagaInstanceState,
  SagaStepState,
  SagaStore,
  SagaTransaction,
  SagaUpdate,
} from './saga.types';

type AnyState = SagaInstanceState<Record<string, unknown>>;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Nơi lưu saga trong bộ nhớ, cho test của bộ điều phối và của các saga. Ghi lại mọi lần ghi kèm transaction
 * được truyền vào, để test kiểm được "bước ghi tiến độ trong transaction của chính nó".
 */
export class InMemorySagaStore implements SagaStore {
  private readonly rows = new Map<string, AnyState>();
  private sequence = 0;

  readonly creates: Array<{ input: SagaCreateInput<Record<string, unknown>>; transaction?: SagaTransaction }> = [];
  readonly writes: Array<{
    id: string;
    changes: SagaUpdate<Record<string, unknown>>;
    transaction?: SagaTransaction;
    before: AnyState;
  }> = [];

  async create<TContext>(
    input: SagaCreateInput<TContext>,
    transaction?: SagaTransaction,
  ): Promise<SagaInstanceState<TContext>> {
    const row: AnyState = {
      id: String(++this.sequence),
      type: input.type,
      reference: input.reference,
      status: input.status,
      currentStep: input.currentStep,
      steps: clone(input.steps),
      context: clone(input.context) as Record<string, unknown>,
      error: null,
      updatedAt: new Date(),
    };
    this.rows.set(row.id, row);
    this.creates.push({ input: clone(input) as SagaCreateInput<Record<string, unknown>>, transaction });
    return clone(row) as unknown as SagaInstanceState<TContext>;
  }

  async update<TContext>(id: string, changes: SagaUpdate<TContext>, transaction?: SagaTransaction): Promise<void> {
    const row = this.rows.get(id);
    if (!row) throw new Error(`Không có saga ${id}`);
    const copy = clone(changes) as SagaUpdate<Record<string, unknown>>;
    this.writes.push({ id, changes: copy, transaction, before: clone(row) });
    Object.assign(row, copy, { updatedAt: new Date() });
  }

  async claimStale(staleBefore: Date, limit: number): Promise<SagaInstanceState[]> {
    const stale = [...this.rows.values()]
      .filter(
        (row) =>
          (row.status === SAGA_STATUS.RUNNING || row.status === SAGA_STATUS.COMPENSATING) &&
          row.updatedAt < staleBefore,
      )
      .slice(0, limit);
    for (const row of stale) row.updatedAt = new Date();
    return stale.map((row) => clone(row)).map((row) => ({ ...row, updatedAt: new Date(row.updatedAt) }));
  }

  // ---------- chỉ dùng trong test ----------

  /** Đặt sẵn một saga dang dở. */
  seed(input: {
    type: string;
    status: SAGA_STATUS;
    currentStep: number;
    steps: SagaStepState[];
    context: object;
    updatedAt: Date;
  }): AnyState {
    const row: AnyState = {
      id: String(++this.sequence),
      type: input.type,
      reference: null,
      status: input.status,
      currentStep: input.currentStep,
      steps: clone(input.steps),
      context: clone(input.context) as Record<string, unknown>,
      error: null,
      updatedAt: input.updatedAt,
    };
    this.rows.set(row.id, row);
    return row;
  }

  get(id: string): AnyState {
    const row = this.rows.get(id);
    if (!row) throw new Error(`Không có saga ${id}`);
    return row;
  }

  all(): AnyState[] {
    return [...this.rows.values()];
  }

  /** Giả lập transaction chứa lần ghi gần nhất bị rollback. */
  rollbackLastWrite(): void {
    const last = this.writes.pop();
    if (last) this.rows.set(last.id, last.before);
  }
}
