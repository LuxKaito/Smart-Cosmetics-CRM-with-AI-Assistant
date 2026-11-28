import { InMemorySagaStore } from './in-memory-saga.store';
import { SagaOrchestrator } from './saga-orchestrator';
import { SAGA_STATUS, SAGA_STEP_STATUS, SagaDefinition, SagaStep } from './saga.types';

interface Ctx {
  orderCode: string;
  reserved?: boolean;
  pdf?: string;
  url?: string;
}

const silentLogger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

const setup = () => {
  const store = new InMemorySagaStore();
  const orchestrator = new SagaOrchestrator(store, silentLogger);
  const calls: string[] = [];
  const step = (name: string, overrides: Partial<SagaStep<Ctx>> = {}): SagaStep<Ctx> => ({
    name,
    execute: async () => {
      calls.push(`run:${name}`);
    },
    compensate: async () => {
      calls.push(`undo:${name}`);
    },
    ...overrides,
  });
  const fail = (name: string, error: unknown = new Error(`${name} hỏng`)) =>
    step(name, {
      execute: async () => {
        calls.push(`run:${name}`);
        throw error;
      },
    });
  const definition = (steps: SagaStep<Ctx>[], extra: Partial<SagaDefinition<Ctx>> = {}): SagaDefinition<Ctx> => ({
    type: 'TEST',
    recovery: 'compensate',
    steps,
    ...extra,
  });
  return { store, orchestrator, calls, step, fail, definition };
};

const statuses = (store: InMemorySagaStore, sagaId: string) => store.get(sagaId).steps.map((s) => s.status);

describe('SagaOrchestrator.execute', () => {
  it('chạy các bước theo thứ tự, gộp kết quả vào context và lưu COMPLETED', async () => {
    const { store, orchestrator, calls, step, definition } = setup();

    const result = await orchestrator.execute(
      definition([
        step('A', { execute: async () => ({ reserved: true }) }),
        step('B', { execute: async (context) => ({ url: `file-of-${context.orderCode}-${context.reserved}` }) }),
      ]),
      { orderCode: 'DH001430' },
    );

    expect(result.status).toBe(SAGA_STATUS.COMPLETED);
    expect(result.context).toEqual({ orderCode: 'DH001430', reserved: true, url: 'file-of-DH001430-true' });
    expect(calls).toEqual([]);
    const saved = store.get(result.sagaId);
    expect(saved.status).toBe(SAGA_STATUS.COMPLETED);
    expect(saved.context).toEqual(result.context);
    expect(statuses(store, result.sagaId)).toEqual([SAGA_STEP_STATUS.COMPLETED, SAGA_STEP_STATUS.COMPLETED]);
  });

  it('ghi bước đang chạy TRƯỚC khi thực hiện, để dịch vụ dừng giữa chừng vẫn biết bước nào có thể đã chạy', async () => {
    const { store, orchestrator, step, definition } = setup();
    let seen: SAGA_STEP_STATUS[] = [];
    let currentStep = -1;

    const result = await orchestrator.execute(
      definition([
        step('A'),
        step('B', {
          execute: async () => {
            const saved = store.all()[0];
            seen = saved.steps.map((s) => s.status);
            currentStep = saved.currentStep;
          },
        }),
      ]),
      { orderCode: 'DH1' },
    );

    expect(seen).toEqual([SAGA_STEP_STATUS.COMPLETED, SAGA_STEP_STATUS.RUNNING]);
    expect(currentStep).toBe(1);
    expect(result.status).toBe(SAGA_STATUS.COMPLETED);
  });

  it('bước lỗi: hoàn tác theo thứ tự ngược, KỂ CẢ bước vừa lỗi, và trả lỗi gốc', async () => {
    const { store, orchestrator, calls, step, fail, definition } = setup();
    const error = { code: 'INSUFFICIENT_STOCK', statusCode: 400 };

    const result = await orchestrator.execute(definition([step('A'), fail('B', error), step('C')]), {
      orderCode: 'DH1',
    });

    expect(calls).toEqual(['run:A', 'run:B', 'undo:B', 'undo:A']);
    expect(result.status).toBe(SAGA_STATUS.COMPENSATED);
    expect(result.error).toBe(error);
    expect(result.failedStep).toBe('B');
    expect(store.get(result.sagaId).status).toBe(SAGA_STATUS.COMPENSATED);
    expect(statuses(store, result.sagaId)).toEqual([
      SAGA_STEP_STATUS.COMPENSATED,
      SAGA_STEP_STATUS.COMPENSATED,
      SAGA_STEP_STATUS.PENDING,
    ]);
    expect(store.get(result.sagaId).error).toContain('INSUFFICIENT_STOCK');
  });

  it('bước không có compensate được bỏ qua khi hoàn tác', async () => {
    const { orchestrator, calls, step, fail, definition } = setup();

    const result = await orchestrator.execute(
      definition([step('A', { compensate: undefined }), step('B'), fail('C')]),
      {
        orderCode: 'DH1',
      },
    );

    expect(calls).toEqual(['run:A', 'run:B', 'run:C', 'undo:C', 'undo:B']);
    expect(result.status).toBe(SAGA_STATUS.COMPENSATED);
  });

  it('một lần hoàn tác lỗi không chặn các bước còn lại; saga ở COMPENSATING chờ thử lại', async () => {
    const { store, orchestrator, calls, step, fail, definition } = setup();
    const releaseStock = jest.fn().mockRejectedValue(new Error('catalog không trả lời'));

    const result = await orchestrator.execute(
      definition([step('CREATE'), step('RESERVE', { compensate: releaseStock }), fail('ACTIVATE')]),
      { orderCode: 'DH1' },
    );

    expect(calls).toEqual(['run:CREATE', 'run:RESERVE', 'run:ACTIVATE', 'undo:ACTIVATE', 'undo:CREATE']);
    expect(result.status).toBe(SAGA_STATUS.COMPENSATING);
    expect(statuses(store, result.sagaId)).toEqual([
      SAGA_STEP_STATUS.COMPENSATED,
      SAGA_STEP_STATUS.COMPENSATION_FAILED,
      SAGA_STEP_STATUS.COMPENSATED,
    ]);
  });

  it('chính sách retry: bước lỗi không hoàn tác, saga ở RUNNING chờ chạy lại', async () => {
    const { store, orchestrator, calls, step, fail, definition } = setup();

    const result = await orchestrator.execute(definition([step('CANCEL'), fail('RELEASE')], { recovery: 'retry' }), {
      orderCode: 'DH1',
    });

    expect(calls).toEqual(['run:CANCEL', 'run:RELEASE']);
    expect(result.status).toBe(SAGA_STATUS.RUNNING);
    expect(result.failedStep).toBe('RELEASE');
    expect(statuses(store, result.sagaId)).toEqual([SAGA_STEP_STATUS.COMPLETED, SAGA_STEP_STATUS.FAILED]);
    expect(store.get(result.sagaId).currentStep).toBe(1);
  });

  it('toPersistedContext: dữ liệu chỉ cần trong bộ nhớ không bị lưu', async () => {
    const { store, orchestrator, step, definition } = setup();

    const result = await orchestrator.execute(
      definition(
        [
          step('PDF', { execute: async () => ({ pdf: 'x'.repeat(1000) }) }),
          step('UPLOAD', { execute: async (c) => ({ url: `u${c.pdf?.length}` }) }),
        ],
        {
          toPersistedContext: ({ pdf: _pdf, ...rest }) => rest,
        },
      ),
      { orderCode: 'DH1' },
    );

    expect(result.context.pdf).toHaveLength(1000);
    expect(store.get(result.sagaId).context).toEqual({ orderCode: 'DH1', url: 'u1000' });
  });
});

describe('bước ghi tiến độ trong transaction của chính nó (handle.commit)', () => {
  it('chuyển transaction của bước cho nơi lưu và không ghi lần hai', async () => {
    const { store, orchestrator, step, definition } = setup();
    const transaction = { name: 'tx-1' };

    const result = await orchestrator.execute(
      definition([
        step('A'),
        step('ACTIVATE', {
          execute: async (_context, handle) => {
            await handle.commit(transaction, { reserved: true });
          },
        }),
      ]),
      { orderCode: 'DH1' },
    );

    const writes = store.writes.filter((write) => write.transaction === transaction);
    expect(writes).toHaveLength(1);
    expect(writes[0].changes).toMatchObject({ status: SAGA_STATUS.COMPLETED });
    // Sau lần ghi trong transaction không còn lần ghi nào khác cho bước này.
    expect(store.writes[store.writes.length - 1]).toBe(writes[0]);
    expect(result.status).toBe(SAGA_STATUS.COMPLETED);
    expect(result.context.reserved).toBe(true);
  });

  it('transaction của bước hỏng sau khi đã commit tiến độ: coi như bước lỗi và hoàn tác', async () => {
    const { store, orchestrator, calls, step, definition } = setup();

    const result = await orchestrator.execute(
      definition([
        step('A'),
        step('B', {
          execute: async (_context, handle) => {
            await handle.commit({ name: 'tx' });
            store.rollbackLastWrite();
            throw new Error('commit transaction thất bại');
          },
        }),
      ]),
      { orderCode: 'DH1' },
    );

    expect(calls).toEqual(['run:A', 'undo:B', 'undo:A']);
    expect(result.status).toBe(SAGA_STATUS.COMPENSATED);
  });

  describe('createWithFirstStep', () => {
    it('dòng saga được tạo bởi commit của bước đầu, kèm reference và bước đầu đã COMPLETED', async () => {
      const { store, orchestrator, step, definition } = setup();
      const transaction = { name: 'tx-create-order' };

      const result = await orchestrator.execute(
        definition(
          [
            step('CREATE', {
              execute: async (_context, handle) => {
                expect(store.all()).toHaveLength(0);
                await handle.commit(transaction, { reserved: false }, '42');
              },
            }),
            step('RESERVE'),
          ],
          { createWithFirstStep: true },
        ),
        { orderCode: 'DH1' },
      );

      expect(store.creates).toHaveLength(1);
      expect(store.creates[0].transaction).toBe(transaction);
      expect(store.creates[0].input).toMatchObject({ reference: '42', currentStep: 1, status: SAGA_STATUS.RUNNING });
      expect(store.creates[0].input.steps.map((s) => s.status)).toEqual([
        SAGA_STEP_STATUS.COMPLETED,
        SAGA_STEP_STATUS.PENDING,
      ]);
      expect(result.status).toBe(SAGA_STATUS.COMPLETED);
    });

    it('bước đầu lỗi: không có dòng saga, không hoàn tác gì, ném lại lỗi gốc', async () => {
      const { store, orchestrator, calls, step, fail, definition } = setup();
      const error = new Error('voucher hết lượt');

      await expect(
        orchestrator.execute(definition([fail('CREATE', error), step('RESERVE')], { createWithFirstStep: true }), {
          orderCode: 'DH1',
        }),
      ).rejects.toBe(error);

      expect(store.all()).toHaveLength(0);
      expect(calls).toEqual(['run:CREATE']);
    });

    it('bước đầu quên gọi commit là lỗi lập trình, báo ngay', async () => {
      const { orchestrator, step, definition } = setup();

      await expect(
        orchestrator.execute(definition([step('CREATE'), step('RESERVE')], { createWithFirstStep: true }), {
          orderCode: 'DH1',
        }),
      ).rejects.toThrow(/handle\.commit/);
    });
  });
});

describe('SagaOrchestrator.recover', () => {
  const longAgo = () => new Date(Date.now() - 10 * 60_000);
  const staleBefore = () => new Date(Date.now() - 5 * 60_000);

  it('saga bị bỏ dở giữa một bước (dịch vụ dừng): hoàn tác cả bước đang chạy dở', async () => {
    const { store, orchestrator, calls, step, definition } = setup();
    const saga = store.seed({
      type: 'TEST',
      status: SAGA_STATUS.RUNNING,
      currentStep: 1,
      steps: [
        { name: 'CREATE', status: SAGA_STEP_STATUS.COMPLETED },
        { name: 'RESERVE', status: SAGA_STEP_STATUS.RUNNING },
        { name: 'ACTIVATE', status: SAGA_STEP_STATUS.PENDING },
      ],
      context: { orderCode: 'DH9' },
      updatedAt: longAgo(),
    });

    const summary = await orchestrator.recover(
      [definition([step('CREATE'), step('RESERVE'), step('ACTIVATE')])],
      staleBefore(),
    );

    expect(calls).toEqual(['undo:RESERVE', 'undo:CREATE']);
    expect(store.get(saga.id).status).toBe(SAGA_STATUS.COMPENSATED);
    expect(summary).toEqual({ claimed: 1, finished: 1, pending: 0 });
  });

  it('saga còn bước hoàn tác lỗi: chỉ thử lại đúng bước đó', async () => {
    const { store, orchestrator, calls, step, definition } = setup();
    const saga = store.seed({
      type: 'TEST',
      status: SAGA_STATUS.COMPENSATING,
      currentStep: 2,
      steps: [
        { name: 'CREATE', status: SAGA_STEP_STATUS.COMPENSATED },
        { name: 'RESERVE', status: SAGA_STEP_STATUS.COMPENSATION_FAILED },
        { name: 'ACTIVATE', status: SAGA_STEP_STATUS.COMPENSATED },
      ],
      context: { orderCode: 'DH9' },
      updatedAt: longAgo(),
    });

    await orchestrator.recover([definition([step('CREATE'), step('RESERVE'), step('ACTIVATE')])], staleBefore());

    expect(calls).toEqual(['undo:RESERVE']);
    expect(store.get(saga.id).status).toBe(SAGA_STATUS.COMPENSATED);
  });

  it('chính sách retry: chạy lại từ bước lỗi, không chạy lại bước đã xong, dùng context đã lưu', async () => {
    const { store, orchestrator, calls, step, definition } = setup();
    const seen: string[] = [];
    const saga = store.seed({
      type: 'TEST',
      status: SAGA_STATUS.RUNNING,
      currentStep: 1,
      steps: [
        { name: 'CANCEL', status: SAGA_STEP_STATUS.COMPLETED },
        { name: 'RELEASE', status: SAGA_STEP_STATUS.FAILED, error: 'catalog không trả lời' },
      ],
      context: { orderCode: 'DH7' },
      updatedAt: longAgo(),
    });

    const summary = await orchestrator.recover(
      [
        definition(
          [
            step('CANCEL'),
            step('RELEASE', {
              execute: async (context) => {
                seen.push(context.orderCode);
              },
            }),
          ],
          { recovery: 'retry' },
        ),
      ],
      staleBefore(),
    );

    expect(calls).toEqual([]);
    expect(seen).toEqual(['DH7']);
    expect(store.get(saga.id).status).toBe(SAGA_STATUS.COMPLETED);
    expect(summary).toEqual({ claimed: 1, finished: 1, pending: 0 });
  });

  it('thử lại vẫn lỗi: saga tiếp tục chờ lần khôi phục sau, không bị bỏ', async () => {
    const { store, orchestrator, step, fail, definition } = setup();
    const saga = store.seed({
      type: 'TEST',
      status: SAGA_STATUS.RUNNING,
      currentStep: 1,
      steps: [
        { name: 'CANCEL', status: SAGA_STEP_STATUS.COMPLETED },
        { name: 'RELEASE', status: SAGA_STEP_STATUS.FAILED },
      ],
      context: { orderCode: 'DH7' },
      updatedAt: longAgo(),
    });

    const summary = await orchestrator.recover(
      [definition([step('CANCEL'), fail('RELEASE')], { recovery: 'retry' })],
      staleBefore(),
    );

    expect(store.get(saga.id).status).toBe(SAGA_STATUS.RUNNING);
    expect(summary).toEqual({ claimed: 1, finished: 0, pending: 1 });
  });

  it('không đụng tới saga còn mới (đang được request khác xử lý) và saga đã kết thúc', async () => {
    const { store, orchestrator, calls, step, definition } = setup();
    store.seed({
      type: 'TEST',
      status: SAGA_STATUS.RUNNING,
      currentStep: 0,
      steps: [{ name: 'A', status: SAGA_STEP_STATUS.RUNNING }],
      context: { orderCode: 'DH1' },
      updatedAt: new Date(),
    });
    store.seed({
      type: 'TEST',
      status: SAGA_STATUS.COMPLETED,
      currentStep: 0,
      steps: [{ name: 'A', status: SAGA_STEP_STATUS.COMPLETED }],
      context: { orderCode: 'DH2' },
      updatedAt: longAgo(),
    });

    const summary = await orchestrator.recover([definition([step('A')])], staleBefore());

    expect(calls).toEqual([]);
    expect(summary).toEqual({ claimed: 0, finished: 0, pending: 0 });
  });

  it('saga của loại không có định nghĩa: bỏ qua và ghi log lỗi, không làm hỏng các saga khác', async () => {
    const { store, orchestrator, calls, step, definition } = setup();
    const common = { status: SAGA_STATUS.RUNNING, currentStep: 0, context: { orderCode: 'DH1' }, updatedAt: longAgo() };
    store.seed({ ...common, type: 'UNKNOWN', steps: [{ name: 'A', status: SAGA_STEP_STATUS.RUNNING }] });
    const known = store.seed({ ...common, type: 'TEST', steps: [{ name: 'A', status: SAGA_STEP_STATUS.RUNNING }] });

    const summary = await orchestrator.recover([definition([step('A')])], staleBefore());

    expect(calls).toEqual(['undo:A']);
    expect(store.get(known.id).status).toBe(SAGA_STATUS.COMPENSATED);
    expect(summary).toEqual({ claimed: 2, finished: 1, pending: 1 });
    expect(silentLogger.error).toHaveBeenCalled();
  });
});
