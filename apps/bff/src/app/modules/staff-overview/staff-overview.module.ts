import { Module } from '@nestjs/common';
import { AdminOverviewModule } from '../admin-overview/admin-overview.module';
import { StaffOverviewController } from './controllers/staff-overview.controller';

@Module({
  imports: [AdminOverviewModule],
  controllers: [StaffOverviewController],
})
export class StaffOverviewModule {}
