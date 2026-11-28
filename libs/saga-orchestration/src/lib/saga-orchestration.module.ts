import { DynamicModule, Logger, Module, ModuleMetadata, Type } from '@nestjs/common';
import { SagaOrchestrator } from './saga-orchestrator';
import { SagaStore } from './saga.types';

/** Token inject của nơi lưu saga do dịch vụ cung cấp. */
export const SAGA_STORE = Symbol('SAGA_STORE');

export interface SagaOrchestrationOptions {
  /** Lớp cài đặt SagaStore của dịch vụ (ví dụ lưu bảng saga_instances bằng TypeORM). */
  store: Type<SagaStore>;
  /** Module mà lớp lưu cần, ví dụ TypeOrmModule.forFeature([SagaInstance]). */
  imports?: ModuleMetadata['imports'];
}

/**
 * Đăng ký một lần ở AppModule của dịch vụ: `SagaOrchestrationModule.forRoot({ store, imports })`,
 * sau đó inject `SagaOrchestrator` ở bất cứ đâu. Thư viện không phụ thuộc cách lưu: khoá học lưu bằng Mongoose,
 * dự án này để dịch vụ tự cung cấp nơi lưu vì entity TypeORM nằm trong từng app.
 */
@Module({})
export class SagaOrchestrationModule {
  static forRoot(options: SagaOrchestrationOptions): DynamicModule {
    return {
      module: SagaOrchestrationModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        { provide: SAGA_STORE, useClass: options.store },
        {
          provide: SagaOrchestrator,
          inject: [SAGA_STORE],
          useFactory: (store: SagaStore) => {
            const logger = new Logger(SagaOrchestrator.name);
            return new SagaOrchestrator(store, {
              log: (message) => logger.log(message),
              warn: (message) => logger.warn(message),
              error: (message) => logger.error(message),
            });
          },
        },
      ],
      exports: [SagaOrchestrator, SAGA_STORE],
    };
  }
}
