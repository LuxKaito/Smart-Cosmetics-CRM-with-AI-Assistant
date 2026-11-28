import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SagaOrchestrationModule } from '@common/saga-orchestration/saga-orchestration.module';
import { SagaInstance } from './entities/saga-instance.entity';
import { SagaRecoveryService } from './services/saga-recovery.service';
import { TypeOrmSagaStore } from './services/typeorm-saga.store';

/** Bộ điều phối saga với nơi lưu là bảng saga_instances, cùng tác vụ khôi phục saga dang dở. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SagaInstance]), SagaOrchestrationModule.forRoot({ store: TypeOrmSagaStore })],
  providers: [SagaRecoveryService],
  exports: [SagaRecoveryService],
})
export class SagaModule {}
