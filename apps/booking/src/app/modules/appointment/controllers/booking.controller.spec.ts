import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { KafkaService } from '@common/kafka/kafka.service';
import { Clock } from '../../../common/clock';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { AppointmentStore, OutboxStore } from '../repositories/appointment.store';
import { AppointmentWriter } from '../services/appointment-writer.service';
import { BookingService } from '../services/booking.service';
import { OutboxRelayService } from '../services/outbox-relay.service';
import { ReminderService } from '../services/reminder.service';
import { StaffBookingService } from '../services/staff-booking.service';
import { customer, FakeClock, FakeSettings, rulesOf, staffActor } from '../testing/fixtures';
import { InMemoryAppointmentStore, InMemoryBookingDb, InMemoryOutboxStore } from '../testing/in-memory.store';
import { BookingController } from './booking.controller';
import { StaffBookingController } from './staff-booking.controller';

// Dựng đúng các provider của AppointmentModule (thay database, Kafka, catalog bằng bản giả) để kiểm DI theo token lớp
// trừu tượng (AppointmentStore, OutboxStore, Clock) và dạng phản hồi TCP `Response.success`.
describe('BookingController, StaffBookingController (DI và phản hồi TCP)', () => {
  const setup = async () => {
    const clock = new FakeClock(new Date('2026-12-01T08:00:00+07:00'));
    const db = new InMemoryBookingDb(() => clock.now());
    const module = await Test.createTestingModule({
      controllers: [BookingController, StaffBookingController],
      providers: [
        { provide: Clock, useValue: clock },
        { provide: AppointmentStore, useValue: new InMemoryAppointmentStore(db) },
        { provide: OutboxStore, useValue: new InMemoryOutboxStore(db) },
        { provide: SettingsGateway, useValue: new FakeSettings(rulesOf()) },
        { provide: KafkaService, useValue: { emit: jest.fn().mockResolvedValue(true) } },
        { provide: ConfigService, useValue: { get: () => undefined } },
        AppointmentWriter,
        BookingService,
        StaffBookingService,
        OutboxRelayService,
        ReminderService,
      ],
    }).compile();
    return { module, db };
  };

  it('đặt lịch qua controller của khách, nhân viên thấy trong danh sách ngày', async () => {
    const { module } = await setup();
    const controller = module.get(BookingController);
    const staff = module.get(StaffBookingController);

    const services = await controller.services();
    expect(services).toMatchObject({ statusCode: 200, data: [{ code: 'soi_da' }, { code: 'tu_van_routine' }] });

    const created = await controller.create({
      ...customer('KH0001'),
      serviceCode: 'soi_da',
      startsAt: '2026-12-02T10:00:00+07:00',
    });
    expect(created.data).toMatchObject({ code: 'LH-20261202-001', status: 'confirmed' });

    const day = await staff.list({ date: '2026-12-02', actor: staffActor });
    expect(day.data?.items.map((item) => item.code)).toEqual(['LH-20261202-001']);
  });
});
