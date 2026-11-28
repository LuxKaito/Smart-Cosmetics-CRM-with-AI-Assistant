import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { SagaOrchestrator } from '@common/saga-orchestration/saga-orchestrator';
import { SagaDefinition } from '@common/saga-orchestration/saga.types';

const MINUTE_MS = 60_000;

/**
 * Xử lý tiếp các saga bị bỏ dở (mục 6.5 của thiết kế: "một tác vụ định kỳ trong order tìm các saga chạy dở quá 5 phút"):
 * - ORDER_PLACE, ORDER_CONFIRM: hoàn tác (trả kho, đánh dấu đơn bỏ dở; xoá tệp hoá đơn);
 * - ORDER_CANCEL: gọi lại việc trả kho cho tới khi catalog trả lời.
 * Chạy mỗi phút và một lần ngay khi dịch vụ khởi động lại.
 */
@Injectable()
export class SagaRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SagaRecoveryService.name);
  private readonly definitions = new Map<string, SagaDefinition<object>>();
  private readonly staleMinutes: number;
  private running = false;

  constructor(
    private readonly orchestrator: SagaOrchestrator,
    configService: ConfigService,
  ) {
    this.staleMinutes = configService.get<number>('ORDER_CONFIG.SAGA_STALE_MINUTES') ?? 5;
  }

  /** Mỗi dịch vụ saga đăng ký định nghĩa của mình để tác vụ khôi phục biết cách chạy tiếp. */
  register<TContext extends object>(definition: SagaDefinition<TContext>): void {
    this.definitions.set(definition.type, definition as SagaDefinition<object>);
  }

  onApplicationBootstrap(): void {
    // Không chờ: việc khôi phục không được làm chậm lúc khởi động, và lỗi của nó không được làm dịch vụ dừng.
    void this.recover();
  }

  @Interval(MINUTE_MS)
  async recover(): Promise<void> {
    // Lượt trước chưa xong (catalog chậm) thì bỏ lượt này, tránh hai lượt chồng nhau.
    if (this.running) return;
    this.running = true;
    try {
      const staleBefore = new Date(Date.now() - this.staleMinutes * MINUTE_MS);
      const summary = await this.orchestrator.recover([...this.definitions.values()], staleBefore);
      if (summary.claimed > 0) {
        this.logger.warn(
          `Khôi phục saga: nhận ${summary.claimed}, xong ${summary.finished}, còn chờ ${summary.pending}`,
        );
      }
    } catch (error) {
      this.logger.error(`Khôi phục saga lỗi: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
