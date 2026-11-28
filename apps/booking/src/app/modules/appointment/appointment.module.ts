import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Clock, SystemClock } from '../../common/clock';
import { BookingController } from './controllers/booking.controller';
import { StaffBookingController } from './controllers/staff-booking.controller';
import { Appointment } from './entities/appointment.entity';
import { NotificationOutbox } from './entities/notification-outbox.entity';
import { AppointmentStore, OutboxStore } from './repositories/appointment.store';
import { AppointmentRepository } from './repositories/appointment.repository';
import { OutboxRepository } from './repositories/outbox.repository';
import { AppointmentWriter } from './services/appointment-writer.service';
import { BookingService } from './services/booking.service';
import { OutboxRelayService } from './services/outbox-relay.service';
import { ReminderScheduler } from './services/reminder.scheduler';
import { ReminderService } from './services/reminder.service';
import { StaffBookingService } from './services/staff-booking.service';

@Module({
  imports: [TypeOrmModule.forFeature([Appointment, NotificationOutbox])],
  controllers: [BookingController, StaffBookingController],
  providers: [
    { provide: Clock, useClass: SystemClock },
    { provide: AppointmentStore, useClass: AppointmentRepository },
    { provide: OutboxStore, useClass: OutboxRepository },
    AppointmentWriter,
    BookingService,
    StaffBookingService,
    OutboxRelayService,
    ReminderService,
    ReminderScheduler,
  ],
})
export class AppointmentModule {}
