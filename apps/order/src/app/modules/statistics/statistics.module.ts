import { Module } from '@nestjs/common';
import { StatisticsController } from './controllers/statistics.controller';
import { StatisticsRepository } from './repositories/statistics.repository';
import { StatisticsService } from './services/statistics.service';

/** Thống kê doanh thu, đơn, sản phẩm bán chạy (mục 6.10). */
@Module({
  controllers: [StatisticsController],
  providers: [StatisticsService, StatisticsRepository],
})
export class StatisticsModule {}
