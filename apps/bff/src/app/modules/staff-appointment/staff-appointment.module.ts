import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { bffAiConfig } from '../ai/ai.config';
import { AiModule } from '../ai/ai.module';
import { StaffAppointmentController } from './controllers/staff-appointment.controller';
import { StaffAppointmentService } from './services/staff-appointment.service';

/**
 * Lịch hẹn tư vấn cho nhân viên (G8 của kế hoạch hợp nhất chatbot). Dùng chung địa chỉ chatbot (bffAiConfig) và
 * nguồn token chatbot của module ai, nên token nhân viên được giữ trong cùng một bộ đệm, khoá `staff:<users.id>`.
 */
@Module({
  imports: [ConfigModule.forFeature(bffAiConfig), AiModule],
  controllers: [StaffAppointmentController],
  providers: [StaffAppointmentService],
})
export class StaffAppointmentModule {}
