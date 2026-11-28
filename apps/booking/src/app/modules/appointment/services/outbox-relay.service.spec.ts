import { ConfigService } from '@nestjs/config';
import { KafkaService } from '@common/kafka/kafka.service';
import { OutboxBatch, OutboxStore } from '../repositories/appointment.store';
import { InMemoryBookingDb, InMemoryOutboxStore } from '../testing/in-memory.store';
import { OutboxRelayService } from './outbox-relay.service';

const config = { get: () => 5_000 } as unknown as ConfigService;

const payload = (code: string) => ({
  kind: 'confirmed' as const,
  appointmentId: code,
  customerCode: 'KH0001',
  customerName: 'A',
  email: 'a@example.test',
  serviceName: 'Soi da',
  startsAt: '2026-12-02T10:00:00+07:00',
  endsAt: '2026-12-02T10:30:00+07:00',
  previousStartsAt: null,
  previousEndsAt: null,
  note: null,
  cancelReason: null,
  cancelledBy: null,
});

const setup = (emit: jest.Mock = jest.fn().mockResolvedValue(true)) => {
  const db = new InMemoryBookingDb(() => new Date());
  const store = new InMemoryOutboxStore(db);
  const kafka = { emit } as unknown as KafkaService;
  const relay = new OutboxRelayService(store, kafka, config);
  const add = (code: string) =>
    db.outbox.push({
      id: String(db.outbox.length + 1),
      appointmentCode: code,
      kind: 'confirmed',
      payload: payload(code),
      status: 'pending',
      attempts: 0,
      lastError: null,
    });
  return { db, store, relay, emit, add };
};

describe('OutboxRelayService', () => {
  it('phát từng dòng (khoá theo mã lịch), chờ Kafka xác nhận rồi mới đánh published, commit một lần', async () => {
    const { db, store, relay, emit, add } = setup();
    add('LH-20261202-001');
    add('LH-20261202-002');

    await expect(relay.tick()).resolves.toEqual({ kind: 'done', published: 2 });
    expect(emit).toHaveBeenNthCalledWith(
      1,
      'appointment-notification',
      expect.objectContaining({ outboxId: 1, outboxSource: 'booking', appointmentId: 'LH-20261202-001' }),
      'LH-20261202-001',
    );
    expect(db.outbox.map((row) => row.status)).toEqual(['published', 'published']);
    expect(store.commits).toBe(1);

    // Lượt sau không còn gì chờ: không phát lại.
    await expect(relay.tick()).resolves.toEqual({ kind: 'done', published: 0 });
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('Kafka không xác nhận: rollback cả lô, tăng attempts, ghi last_error; lượt sau phát lại', async () => {
    const emit = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValue(true);
    const { db, store, relay, add } = setup(emit);
    add('LH-20261202-001');
    add('LH-20261202-002');

    await expect(relay.tick()).resolves.toMatchObject({ kind: 'kafka-error', outboxId: '2' });
    expect(store.rollbacks).toBe(1);
    expect(db.outbox.map((row) => row.status)).toEqual(['pending', 'pending']);
    expect(db.outbox[1]).toMatchObject({ attempts: 1, lastError: expect.stringContaining('Kafka') });

    await expect(relay.tick()).resolves.toEqual({ kind: 'done', published: 2 });
    expect(db.outbox.map((row) => row.status)).toEqual(['published', 'published']);
  });

  it('cờ chống chạy chồng: lượt thứ hai khi lượt trước chưa xong trả busy', async () => {
    let release: (value: boolean) => void = () => undefined;
    const emit = jest.fn().mockReturnValue(new Promise<boolean>((resolve) => (release = resolve)));
    const { relay, add } = setup(emit);
    add('LH-20261202-001');

    const first = relay.tick();
    await expect(relay.tick()).resolves.toEqual({ kind: 'busy' });
    await new Promise((resolve) => setImmediate(resolve));
    release(true);
    await expect(first).resolves.toEqual({ kind: 'done', published: 1 });
  });

  it('không đọc được outbox: db-error, không ném lỗi; ghi published lỗi thì rollback', async () => {
    const failing = {
      claimPending: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      recordFailure: jest.fn(),
    } as unknown as OutboxStore;
    const relay = new OutboxRelayService(failing, { emit: jest.fn() } as unknown as KafkaService, config);
    await expect(relay.tick()).resolves.toMatchObject({ kind: 'db-error' });

    const rollback = jest.fn().mockResolvedValue(undefined);
    const batch: OutboxBatch = {
      rows: [{ id: '1', appointmentCode: 'LH-20261202-001', kind: 'confirmed', payload: payload('LH-20261202-001') }],
      markPublished: jest.fn().mockRejectedValue(new Error('mất kết nối')),
      commit: jest.fn(),
      rollback,
    };
    const broken = {
      claimPending: jest.fn().mockResolvedValue(batch),
      recordFailure: jest.fn(),
    } as unknown as OutboxStore;
    const relay2 = new OutboxRelayService(
      broken,
      { emit: jest.fn().mockResolvedValue(true) } as unknown as KafkaService,
      config,
    );
    await expect(relay2.tick()).resolves.toMatchObject({ kind: 'db-error' });
    expect(rollback).toHaveBeenCalled();
  });

  it('đang dừng dịch vụ: không chạy lượt mới', async () => {
    const { relay, emit, add } = setup();
    add('LH-20261202-001');
    await relay.onModuleDestroy();
    await expect(relay.tick()).resolves.toEqual({ kind: 'stopped' });
    expect(emit).not.toHaveBeenCalled();
  });
});
