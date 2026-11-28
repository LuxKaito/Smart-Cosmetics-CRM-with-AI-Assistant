import {
  SAGA_STATUS,
  SAGA_STEP_STATUS,
  SagaDefinition,
  SagaInstanceState,
  SagaRunResult,
  SagaStepState,
  SagaStore,
  SagaTransaction,
} from './saga.types';

export interface SagaLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface SagaRecoverySummary {
  /** Số saga dang dở được nhận xử lý ở lượt này. */
  claimed: number;
  /** Số saga đã kết thúc (COMPLETED hoặc COMPENSATED) sau lượt này. */
  finished: number;
  /** Số saga vẫn chưa xong, chờ lượt sau. */
  pending: number;
}

/** Trạng thái đang giữ trong bộ nhớ của một lần chạy. */
interface Run<TContext> {
  definition: SagaDefinition<TContext>;
  /** null khi dòng saga chưa được tạo (createWithFirstStep, trước lần commit của bước đầu). */
  sagaId: string | null;
  status: SAGA_STATUS;
  currentStep: number;
  steps: SagaStepState[];
  context: TContext;
  error: string | null;
}

const now = (): string => new Date().toISOString();

/** Lỗi nghiệp vụ đi qua TCP là đối tượng thường, không phải Error; lấy phần mô tả đọc được để lưu. */
const describeError = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const consoleLogger: SagaLogger = {
  log: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
};

/**
 * Bộ điều phối saga (orchestration): chạy lần lượt các bước của một định nghĩa, lưu tiến độ sau mỗi bước,
 * hoàn tác theo thứ tự ngược khi có bước lỗi, và xử lý tiếp các saga bị bỏ dở.
 *
 * Khác với bản của khoá học ở ba điểm, đều để chịu được việc dịch vụ kia không trả lời hoặc dịch vụ mình dừng giữa chừng:
 * - bước vừa lỗi cũng được hoàn tác (lời gọi hết thời hạn chờ có thể đã được thực hiện ở phía bên kia);
 * - hoàn tác lỗi không bị bỏ qua: saga ở lại COMPENSATING và `recover()` thử lại;
 * - một bước là transaction cục bộ có thể ghi tiến độ saga trong chính transaction đó (`handle.commit`).
 */
export class SagaOrchestrator {
  constructor(
    private readonly store: SagaStore,
    private readonly logger: SagaLogger = consoleLogger,
  ) {}

  /**
   * Chạy một saga mới.
   * @returns status COMPLETED khi mọi bước xong; COMPENSATED/COMPENSATING khi đã (hoặc đang) hoàn tác;
   *   RUNNING khi định nghĩa có recovery = 'retry' và một bước lỗi (sẽ được `recover()` chạy lại).
   * @throws lỗi gốc của bước đầu khi `createWithFirstStep` và bước đầu thất bại: lúc đó chưa có gì được lưu.
   */
  async execute<TContext extends object>(
    definition: SagaDefinition<TContext>,
    context: TContext,
  ): Promise<SagaRunResult<TContext>> {
    const run: Run<TContext> = {
      definition,
      sagaId: null,
      status: SAGA_STATUS.RUNNING,
      currentStep: 0,
      steps: definition.steps.map((step) => ({ name: step.name, status: SAGA_STEP_STATUS.PENDING })),
      context: { ...context },
      error: null,
    };

    if (!definition.createWithFirstStep) {
      const created = await this.store.create<TContext>(this.snapshot(run, null));
      run.sagaId = created.id;
    }

    return this.advance(run, 0);
  }

  /**
   * Xử lý tiếp các saga không có tiến triển từ trước `staleBefore` (dịch vụ dừng giữa chừng, hoặc lần trước
   * dịch vụ kia không trả lời). Gọi từ tác vụ định kỳ và lúc khởi động.
   */
  async recover(
    definitions: Array<SagaDefinition<object>>,
    staleBefore: Date,
    limit = 20,
  ): Promise<SagaRecoverySummary> {
    const byType = new Map(definitions.map((definition) => [definition.type, definition]));
    const instances = await this.store.claimStale(staleBefore, limit);
    const summary: SagaRecoverySummary = { claimed: instances.length, finished: 0, pending: 0 };

    for (const instance of instances) {
      const definition = byType.get(instance.type);
      if (!definition) {
        this.logger.error(`Saga ${instance.id}: không có định nghĩa cho loại ${instance.type}, bỏ qua`);
        summary.pending += 1;
        continue;
      }

      try {
        const result = await this.resume(definition, instance);
        if (result.status === SAGA_STATUS.COMPLETED || result.status === SAGA_STATUS.COMPENSATED) summary.finished += 1;
        else summary.pending += 1;
      } catch (error) {
        // Lỗi của một saga (ví dụ mất kết nối database) không được chặn các saga còn lại.
        this.logger.error(`Saga ${instance.id}: khôi phục lỗi: ${describeError(error)}`);
        summary.pending += 1;
      }
    }
    return summary;
  }

  private async resume<TContext extends object>(
    definition: SagaDefinition<TContext>,
    instance: SagaInstanceState,
  ): Promise<SagaRunResult<TContext>> {
    // Định nghĩa có thể đã đổi số bước giữa hai lần triển khai; ghép theo tên, bước mới coi như chưa chạy.
    const saved = new Map(instance.steps.map((step) => [step.name, step]));
    const run: Run<TContext> = {
      definition,
      sagaId: instance.id,
      status: instance.status,
      currentStep: instance.currentStep,
      steps: definition.steps.map(
        (step) => saved.get(step.name) ?? { name: step.name, status: SAGA_STEP_STATUS.PENDING },
      ),
      context: instance.context as TContext,
      error: instance.error,
    };
    this.logger.warn(`Saga ${instance.id} (${instance.type}) dang dở ở trạng thái ${instance.status}, xử lý tiếp`);

    if (run.status === SAGA_STATUS.COMPENSATING || definition.recovery === 'compensate') {
      await this.compensate(run);
      return this.result(run);
    }

    const firstUnfinished = run.steps.findIndex((step) => step.status !== SAGA_STEP_STATUS.COMPLETED);
    return this.advance(run, firstUnfinished === -1 ? run.steps.length : firstUnfinished);
  }

  private async advance<TContext extends object>(
    run: Run<TContext>,
    fromIndex: number,
  ): Promise<SagaRunResult<TContext>> {
    const { definition } = run;

    for (let index = fromIndex; index < definition.steps.length; index++) {
      const step = definition.steps[index]!;
      const isLast = index === definition.steps.length - 1;
      const before = {
        steps: run.steps.map((state) => ({ ...state })),
        context: { ...run.context },
        sagaId: run.sagaId,
      };

      run.currentStep = index;
      run.steps[index] = { ...run.steps[index]!, status: SAGA_STEP_STATUS.RUNNING, startedAt: now(), error: null };
      // Ghi "đang chạy" trước khi thực hiện: nếu dịch vụ dừng giữa chừng, lần khôi phục biết bước này có thể đã chạy.
      if (run.sagaId) await this.persist(run);

      let committedByStep = false;
      const markCompleted = (patch?: Partial<TContext>) => {
        if (patch) Object.assign(run.context, patch);
        run.steps[index] = { ...run.steps[index]!, status: SAGA_STEP_STATUS.COMPLETED, completedAt: now() };
        run.currentStep = isLast ? index : index + 1;
        // Saga 'retry' có thể đã lỗi ở lần trước rồi mới xong: lỗi cũ không còn đúng nữa.
        if (isLast) {
          run.status = SAGA_STATUS.COMPLETED;
          run.error = null;
        }
      };

      try {
        const patch = await step.execute(run.context, {
          commit: async (transaction: SagaTransaction, stepPatch?: Partial<TContext>, reference?: string | null) => {
            markCompleted(stepPatch);
            if (run.sagaId) {
              await this.persist(run, transaction);
            } else {
              const created = await this.store.create<TContext>(this.snapshot(run, reference ?? null), transaction);
              run.sagaId = created.id;
            }
            committedByStep = true;
          },
        });

        if (!committedByStep) {
          if (!run.sagaId) {
            throw new Error(
              `Saga ${definition.type}: bước đầu "${step.name}" phải gọi handle.commit() vì createWithFirstStep = true`,
            );
          }
          markCompleted((patch as Partial<TContext> | undefined) ?? undefined);
          await this.persist(run);
        }
      } catch (error) {
        // Bước đã ghi tiến độ trong transaction của nó rồi mới lỗi: transaction đó rollback, nên bỏ cả phần ghi trong bộ nhớ.
        if (committedByStep) {
          run.steps = before.steps;
          run.context = before.context as TContext;
          run.sagaId = before.sagaId;
          run.status = SAGA_STATUS.RUNNING;
          run.currentStep = index;
        }
        // Chưa có dòng saga nào (bước đầu của createWithFirstStep): không có gì để hoàn tác.
        if (!run.sagaId) throw error;

        return this.handleFailure(run, index, error);
      }
    }

    if (run.status !== SAGA_STATUS.COMPLETED) {
      // Chỉ xảy ra khi khôi phục một saga mà mọi bước đã xong nhưng trạng thái chưa kịp ghi.
      run.status = SAGA_STATUS.COMPLETED;
      await this.persist(run);
    }
    this.logger.log(`Saga ${run.sagaId} (${definition.type}) hoàn tất`);
    return this.result(run);
  }

  private async handleFailure<TContext extends object>(
    run: Run<TContext>,
    index: number,
    error: unknown,
  ): Promise<SagaRunResult<TContext>> {
    const step = run.definition.steps[index]!;
    run.error = `${step.name}: ${describeError(error)}`;
    run.steps[index] = {
      ...run.steps[index]!,
      status: SAGA_STEP_STATUS.FAILED,
      error: describeError(error),
      completedAt: now(),
    };
    this.logger.warn(`Saga ${run.sagaId} (${run.definition.type}) lỗi ở bước ${step.name}: ${describeError(error)}`);

    if (run.definition.recovery === 'retry') {
      await this.persist(run);
      return { ...this.result(run), error, failedStep: step.name };
    }

    await this.compensate(run);
    return { ...this.result(run), error, failedStep: step.name };
  }

  /** Hoàn tác theo thứ tự ngược mọi bước đã chạy hoặc có thể đã chạy. Bước hoàn tác lỗi được giữ lại để thử lại. */
  private async compensate<TContext extends object>(run: Run<TContext>): Promise<void> {
    run.status = SAGA_STATUS.COMPENSATING;
    await this.persist(run);

    let allCompensated = true;
    for (let index = run.steps.length - 1; index >= 0; index--) {
      const state = run.steps[index]!;
      if (state.status === SAGA_STEP_STATUS.PENDING || state.status === SAGA_STEP_STATUS.COMPENSATED) continue;

      const step = run.definition.steps[index]!;
      if (step.compensate) {
        run.steps[index] = { ...state, status: SAGA_STEP_STATUS.COMPENSATING };
        await this.persist(run);
        try {
          await step.compensate(run.context);
        } catch (error) {
          allCompensated = false;
          run.steps[index] = {
            ...run.steps[index]!,
            status: SAGA_STEP_STATUS.COMPENSATION_FAILED,
            error: describeError(error),
          };
          this.logger.error(`Saga ${run.sagaId}: hoàn tác bước ${step.name} lỗi, sẽ thử lại: ${describeError(error)}`);
          await this.persist(run);
          continue;
        }
      }
      run.steps[index] = { ...run.steps[index]!, status: SAGA_STEP_STATUS.COMPENSATED, compensatedAt: now() };
      await this.persist(run);
    }

    if (allCompensated) {
      run.status = SAGA_STATUS.COMPENSATED;
      await this.persist(run);
      this.logger.log(`Saga ${run.sagaId} (${run.definition.type}) đã hoàn tác xong`);
    }
  }

  private persist<TContext extends object>(run: Run<TContext>, transaction?: SagaTransaction): Promise<void> {
    if (!run.sagaId) throw new Error('Saga chưa được tạo');
    return this.store.update<TContext>(
      run.sagaId,
      {
        status: run.status,
        currentStep: run.currentStep,
        steps: run.steps,
        context: this.persistedContext(run),
        error: run.error,
      },
      transaction,
    );
  }

  private snapshot<TContext extends object>(run: Run<TContext>, reference: string | null) {
    return {
      type: run.definition.type,
      reference,
      status: run.status,
      currentStep: run.currentStep,
      steps: run.steps,
      context: this.persistedContext(run),
    };
  }

  private persistedContext<TContext extends object>(run: Run<TContext>): Partial<TContext> {
    return run.definition.toPersistedContext ? run.definition.toPersistedContext(run.context) : run.context;
  }

  private result<TContext extends object>(run: Run<TContext>): SagaRunResult<TContext> {
    return { sagaId: run.sagaId as string, status: run.status, context: run.context };
  }
}
