import { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from '@common/utils/snake-naming.strategy';
import { Appointment } from './appointment.entity';
import { NotificationOutbox } from './notification-outbox.entity';

// Dựng metadata TypeORM của hai bảng mà không kết nối database: bắt lỗi khai báo entity (tên cột, chỉ mục, CHECK) trước
// khi synchronize chạy thật trên booking_db.
describe('entity của booking_db', () => {
  const build = async () => {
    const dataSource = new DataSource({
      type: 'postgres',
      entities: [Appointment, NotificationOutbox],
      namingStrategy: new SnakeNamingStrategy(),
    });
    await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
    return dataSource;
  };

  it('appointments: đủ cột của kế hoạch (snake_case), mã lịch duy nhất, chỉ mục starts_at và (customer_code, status)', async () => {
    const metadata = (await build()).getMetadata(Appointment);
    expect(metadata.tableName).toBe('appointments');
    const columns = metadata.columns.map((column) => column.databaseName);
    [
      'id',
      'code',
      'customer_code',
      'customer_name',
      'customer_email',
      'customer_phone',
      'service_code',
      'service_name',
      'duration_minutes',
      'service_prepare',
      'seat',
      'starts_at',
      'ends_at',
      'status',
      'note',
      'cancel_reason',
      'cancelled_by',
      'cancelled_at',
      'source',
      'google_event_id',
      'calendar_status',
      'reminder_sent_at',
      'scheduled_at',
      'created_at',
      'updated_at',
    ].forEach((name) => expect(columns).toContain(name));

    const indices = metadata.indices.map((index) => ({
      name: index.name,
      unique: index.isUnique,
      columns: index.columns.map((column) => column.databaseName),
    }));
    expect(indices).toContainEqual({ name: 'uq_appointments_code', unique: true, columns: ['code'] });
    expect(indices).toContainEqual(expect.objectContaining({ unique: false, columns: ['starts_at'] }));
    expect(indices).toContainEqual(expect.objectContaining({ unique: false, columns: ['customer_code', 'status'] }));
    expect(metadata.checks.map((check) => check.expression)).toContain(`"ends_at" > "starts_at"`);
  });

  it('notification_outbox: cột của mẫu outbox, chỉ mục một phần cho dòng pending', async () => {
    const metadata = (await build()).getMetadata(NotificationOutbox);
    expect(metadata.tableName).toBe('notification_outbox');
    expect(metadata.columns.map((column) => column.databaseName).sort()).toEqual(
      [
        'id',
        'appointment_code',
        'kind',
        'payload',
        'status',
        'attempts',
        'last_error',
        'created_at',
        'published_at',
      ].sort(),
    );
    expect(metadata.indices.find((index) => index.name === 'ix_notification_outbox_pending')?.where).toBe(
      `"status" = 'pending'`,
    );
  });
});
