/** Trạng thái của một lần chạy saga. */
export enum SAGA_STATUS {
  /** Đang chạy tiến, hoặc đang chờ tác vụ khôi phục chạy tiếp. */
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  /** Đang hoàn tác, hoặc còn bước chưa hoàn tác được và đang chờ tác vụ khôi phục thử lại. */
  COMPENSATING = 'COMPENSATING',
  /** Đã hoàn tác xong mọi bước. */
  COMPENSATED = 'COMPENSATED',
}

export enum SAGA_STEP_STATUS {
  PENDING = 'PENDING',
  RUNNING = 'RUNNING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  COMPENSATING = 'COMPENSATING',
  COMPENSATED = 'COMPENSATED',
  /** Hoàn tác lỗi; tác vụ khôi phục sẽ thử lại. */
  COMPENSATION_FAILED = 'COMPENSATION_FAILED',
}

/** Một phần tử của cột `steps` (jsonb): tên, trạng thái, lỗi, thời điểm. */
export interface SagaStepState {
  name: string;
  status: SAGA_STEP_STATUS;
  error?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  compensatedAt?: string | null;
}

/** Một dòng saga_instances dưới dạng mà bộ điều phối dùng. */
export interface SagaInstanceState<TContext = Record<string, unknown>> {
  id: string;
  type: string;
  /** Khoá của đối tượng nghiệp vụ mà saga xử lý (ở dịch vụ order là orders.id). */
  reference: string | null;
  status: SAGA_STATUS;
  currentStep: number;
  steps: SagaStepState[];
  context: TContext;
  error: string | null;
  updatedAt: Date;
}

/**
 * Transaction của nơi lưu saga (với TypeORM là EntityManager). Bộ điều phối không biết nó là gì,
 * chỉ chuyển nguyên từ bước sang nơi lưu.
 */
export type SagaTransaction = unknown;

export interface SagaStepHandle<TContext> {
  /**
   * Ghi "bước này đã xong" NGAY TRONG transaction của bước, để dữ liệu nghiệp vụ và tiến độ saga cùng commit
   * hoặc cùng rollback. Bước không gọi hàm này thì bộ điều phối tự ghi sau khi `execute` trả về.
   * @param patch dữ liệu bước muốn thêm vào context
   * @param reference khoá đối tượng nghiệp vụ (chỉ có tác dụng ở lần ghi tạo dòng saga)
   */
  commit(transaction: SagaTransaction, patch?: Partial<TContext>, reference?: string | null): Promise<void>;
}

export interface SagaStep<TContext> {
  name: string;
  /** Thực hiện bước. Giá trị trả về được gộp vào context. Ném lỗi nghĩa là bước thất bại. */
  execute(context: TContext, handle: SagaStepHandle<TContext>): Promise<Partial<TContext> | void>;
  /**
   * Hoàn tác bước. PHẢI gọi lặp được và phải an toàn cả khi `execute` chưa chạy xong: bộ điều phối hoàn tác
   * cả bước vừa lỗi, vì một lời gọi sang dịch vụ khác hết thời hạn chờ có thể đã được thực hiện.
   */
  compensate?(context: TContext): Promise<void>;
}

export interface SagaDefinition<TContext> {
  type: string;
  steps: SagaStep<TContext>[];
  /**
   * Việc làm khi một bước lỗi hoặc khi saga bị bỏ dở (dịch vụ dừng giữa chừng):
   * - `compensate`: hoàn tác các bước đã chạy theo thứ tự ngược.
   * - `retry`: giữ nguyên, tác vụ khôi phục chạy lại từ bước lỗi cho tới khi xong (các bước phải gọi lặp được).
   */
  recovery: 'compensate' | 'retry';
  /**
   * true: dòng saga được tạo bởi lần `handle.commit` của bước đầu, trong transaction của bước đó.
   * Bước đầu lỗi thì transaction rollback, không có dòng saga nào và không có gì phải hoàn tác.
   */
  createWithFirstStep?: boolean;
  /** Lọc context trước khi lưu, ví dụ bỏ nội dung tệp lớn chỉ cần trong bộ nhớ. */
  toPersistedContext?(context: TContext): Partial<TContext>;
}

export interface SagaCreateInput<TContext> {
  type: string;
  reference: string | null;
  status: SAGA_STATUS;
  currentStep: number;
  steps: SagaStepState[];
  context: Partial<TContext>;
}

export type SagaUpdate<TContext> = Partial<
  Pick<SagaInstanceState<TContext>, 'status' | 'currentStep' | 'steps' | 'error'>
> & {
  context?: Partial<TContext>;
};

/** Nơi lưu saga. Dịch vụ dùng thư viện tự cài đặt (order lưu bảng saga_instances bằng TypeORM). */
export interface SagaStore {
  create<TContext>(
    input: SagaCreateInput<TContext>,
    transaction?: SagaTransaction,
  ): Promise<SagaInstanceState<TContext>>;
  update<TContext>(id: string, changes: SagaUpdate<TContext>, transaction?: SagaTransaction): Promise<void>;
  /**
   * Lấy các saga chưa kết thúc (RUNNING, COMPENSATING) không có tiến triển từ trước `staleBefore`, đồng thời
   * đánh dấu đã nhận (cập nhật updated_at) để tiến trình khác không xử lý trùng.
   */
  claimStale(staleBefore: Date, limit: number): Promise<SagaInstanceState[]>;
}

export interface SagaRunResult<TContext> {
  sagaId: string;
  status: SAGA_STATUS;
  context: TContext;
  /** Lỗi của bước thất bại (nguyên đối tượng lỗi), có khi status khác COMPLETED. */
  error?: unknown;
  failedStep?: string;
}
