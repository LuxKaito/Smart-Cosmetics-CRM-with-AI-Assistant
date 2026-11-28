import { ConfigService } from '@nestjs/config';
import { Message } from 'kafkajs';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { ChatbotRepository, OutboxNotificationRow } from '../repositories/chatbot.repository';
import { AppointmentOutboxPoller, OUTBOX_BATCH_SIZE } from './appointment-outbox.poller';

const config = { get: () => 5000 } as unknown as ConfigService;

const row = (id: number, appointmentId = `LH-20261206-00${id}`): OutboxNotificationRow => ({
  id,
  appointment_id: appointmentId,
  kind: 'confirmed',
  status: 'pending',
  payload: {
    kind: 'confirmed',
    appointmentId,
    customerCode: 'KH0401',
    customerName: 'Lan',
    email: 'lan@example.test',
    serviceName: 'Soi da',
    startsAt: '2026-12-06T09:00:00+07:00',
    endsAt: '2026-12-06T09:30:00+07:00',
    previousStartsAt: null,
    previousEndsAt: null,
    note: null,
    cancelReason: null,
  },
});

/** Repository giả: ghi lại thứ tự các bước của transaction để kiểm tra "chỉ đánh published sau khi Kafka xác nhận". */
const setup = (rows: OutboxNotificationRow[] = [row(1), row(2)]) => {
  const steps: string[] = [];
  const batch = {
    rows,
    markPublished: jest.fn(async (item: OutboxNotificationRow) => void steps.push(`published:${item.id}`)),
    commit: jest.fn(async () => void steps.push('commit')),
    rollback: jest.fn(async () => void steps.push('rollback')),
  };
  const repository = {
    claimPendingNotifications: jest.fn(async (limit: number) => {
      steps.push(`claim:${limit}`);
      return batch;
    }),
    recordNotificationFailure: jest.fn(async (id: number, error: string) => void steps.push(`failure:${id}:${error}`)),
  };
  const sent: { topic: string; messages: Message[] }[] = [];
  const kafka = {
    publish: jest.fn(async (topic: string, messages: Message[]) => {
      steps.push(`kafka:${messages.map((message) => message.key).join(',')}`);
      sent.push({ topic, messages });
    }),
  };
  const poller = new AppointmentOutboxPoller(
    repository as unknown as ChatbotRepository,
    kafka as unknown as BridgeKafkaService,
    config,
  );
  return { steps, batch, repository, kafka, sent, poller };
};

describe('AppointmentOutboxPoller', () => {
  it('thành công: phát từng dòng (kèm outboxId kiểu số), chờ ack rồi mới đánh published, cuối cùng COMMIT', async () => {
    const { steps, sent, poller } = setup();

    await expect(poller.tick()).resolves.toEqual({ kind: 'done', published: 2 });

    expect(steps).toEqual([
      `claim:${OUTBOX_BATCH_SIZE}`,
      'kafka:LH-20261206-001',
      'published:1',
      'kafka:LH-20261206-002',
      'published:2',
      'commit',
    ]);
    expect(sent[0].topic).toBe('appointment-notification');
    const event = JSON.parse(String(sent[0].messages[0].value));
    expect(event).toMatchObject({ outboxId: 1, kind: 'confirmed', appointmentId: 'LH-20261206-001' });
    expect(typeof event.outboxId).toBe('number');
    expect(event.email).toBe('lan@example.test');
  });

  it('không có dòng nào chờ: chỉ COMMIT, không phát gì', async () => {
    const { steps, kafka, poller } = setup([]);
    await expect(poller.tick()).resolves.toEqual({ kind: 'done', published: 0 });
    expect(kafka.publish).not.toHaveBeenCalled();
    expect(steps).toEqual([`claim:${OUTBOX_BATCH_SIZE}`, 'commit']);
  });

  it('Kafka lỗi: rollback cả lô, rồi (transaction riêng) tăng attempts và ghi lỗi cho dòng lỗi; không commit', async () => {
    const { steps, kafka, repository, poller } = setup();
    kafka.publish
      .mockImplementationOnce(async () => void steps.push('kafka:LH-20261206-001'))
      .mockRejectedValueOnce(Object.assign(new Error('Broker not available'), { code: 'KAFKAJS' }));

    await expect(poller.tick()).resolves.toMatchObject({ kind: 'kafka-error', outboxId: 2 });

    expect(steps).toEqual([
      `claim:${OUTBOX_BATCH_SIZE}`,
      'kafka:LH-20261206-001',
      'published:1',
      'rollback',
      'failure:2:KAFKAJS Broker not available',
    ]);
    expect(steps).not.toContain('commit');
    expect(repository.recordNotificationFailure).toHaveBeenCalledTimes(1);
  });

  it('ghi lỗi cũng hỏng (database sập): lượt vẫn kết thúc êm, không ném lỗi', async () => {
    const { kafka, repository, poller } = setup();
    kafka.publish.mockRejectedValue(new Error('Broker not available'));
    repository.recordNotificationFailure.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(poller.tick()).resolves.toMatchObject({ kind: 'kafka-error', outboxId: 1 });
  });

  it('bảng notification_outbox chưa có: chỉ cảnh báo một lần, không ném lỗi, lượt sau thử lại', async () => {
    const { repository, kafka, poller } = setup();
    const missing = Object.assign(new Error('relation "notification_outbox" does not exist'), { code: '42P01' });
    repository.claimPendingNotifications.mockRejectedValueOnce(missing).mockRejectedValueOnce(missing);
    const warn = jest.spyOn((poller as unknown as { logger: { warn: () => void } }).logger, 'warn');

    await expect(poller.tick()).resolves.toEqual({ kind: 'missing-table' });
    await expect(poller.tick()).resolves.toEqual({ kind: 'missing-table' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(kafka.publish).not.toHaveBeenCalled();

    // Migration đã chạy: lượt sau đọc được bảng và phát bình thường.
    await expect(poller.tick()).resolves.toEqual({ kind: 'done', published: 2 });
    expect(repository.claimPendingNotifications).toHaveBeenCalledTimes(3);
  });

  it('database chatbot không trả lời: lượt kết thúc êm với db-error', async () => {
    const { repository, poller } = setup();
    repository.claimPendingNotifications.mockRejectedValueOnce(
      Object.assign(new Error('getaddrinfo ENOTFOUND chatbot-postgres'), { code: 'ENOTFOUND' }),
    );
    await expect(poller.tick()).resolves.toMatchObject({ kind: 'db-error' });
  });

  it('ghi trạng thái lỗi sau khi đã phát: rollback (cả lô sẽ phát lại, mail chống trùng theo outboxId)', async () => {
    const { steps, batch, poller } = setup();
    batch.markPublished.mockRejectedValueOnce(new Error('statement timeout'));
    await expect(poller.tick()).resolves.toMatchObject({ kind: 'db-error' });
    expect(steps).toEqual([`claim:${OUTBOX_BATCH_SIZE}`, 'kafka:LH-20261206-001', 'rollback']);
  });

  it('không chạy chồng: lượt mới trong lúc lượt trước chưa xong thì bỏ qua', async () => {
    const { repository, kafka, poller } = setup([row(1)]);
    let release: () => void = () => undefined;
    kafka.publish.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));

    const first = poller.tick();
    await expect(poller.tick()).resolves.toEqual({ kind: 'busy' });
    expect(repository.claimPendingNotifications).toHaveBeenCalledTimes(1);

    release();
    await expect(first).resolves.toEqual({ kind: 'done', published: 1 });
    // Lượt trước xong thì lượt sau chạy được.
    await expect(poller.tick()).resolves.toEqual({ kind: 'done', published: 1 });
  });

  it('onModuleDestroy chờ lượt đang chạy xong và không chạy lượt nào nữa', async () => {
    const { repository, kafka, batch, poller } = setup([row(1)]);
    let release: () => void = () => undefined;
    kafka.publish.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));

    const first = poller.tick();
    // Chờ tới lúc lượt đang đứng ở bước phát Kafka.
    await new Promise((resolve) => setImmediate(resolve));
    const destroyed = poller.onModuleDestroy();
    release();
    await destroyed;
    await expect(first).resolves.toEqual({ kind: 'done', published: 1 });
    expect(batch.commit).toHaveBeenCalledTimes(1);

    await expect(poller.tick()).resolves.toEqual({ kind: 'stopped' });
    expect(repository.claimPendingNotifications).toHaveBeenCalledTimes(1);
  });
});
