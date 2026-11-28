import {
  classifyError,
  firstRetry,
  isEventObject,
  msUntilDue,
  nextRetry,
  originalValueOf,
  parseDeadEnvelope,
  parseRetryEnvelope,
  retryDelayMs,
  retryPartition,
  SyncDataError,
  toDead,
} from './retry-policy.util';

const MINUTE = 60_000;
const policy = { delaysMs: [1, 5, 15, 60].map((minute) => minute * MINUTE), maxAgeMs: 24 * 60 * MINUTE };
const T0 = new Date('2026-11-28T10:00:00.000Z');

describe('classifyError', () => {
  it('chỉ lỗi chắc chắn do dữ liệu (SQLSTATE lớp 22, 23, SyncDataError) là lỗi dữ liệu', () => {
    expect(classifyError({ code: '23505', message: 'duplicate key' })).toBe('data');
    expect(classifyError({ code: '23503' })).toBe('data');
    expect(classifyError({ code: '22001', message: 'value too long' })).toBe('data');
    expect(classifyError(new SyncDataError('x'))).toBe('data');
  });

  it('mọi lỗi khác, kể cả lỗi lạ, là lỗi tạm thời (thử lại chứ không bỏ vào hàng chết)', () => {
    expect(classifyError({ code: 'ECONNREFUSED' })).toBe('transient');
    // Container database đang dừng: tên chatbot-postgres không còn trong DNS của mạng Docker.
    expect(classifyError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND chatbot-postgres' })).toBe('transient');
    expect(classifyError({ code: '57P01' })).toBe('transient');
    expect(classifyError({ code: '42501', message: 'permission denied' })).toBe('transient');
    expect(classifyError(new Error('timeout exceeded when trying to connect'))).toBe('transient');
    expect(classifyError(null)).toBe('transient');
  });
});

describe('isEventObject', () => {
  it('chỉ đối tượng JSON là đọc được', () => {
    expect(isEventObject({ code: 'SP000001' })).toBe(true);
    expect(isEventObject('{hỏng')).toBe(false);
    expect(isEventObject(null)).toBe(false);
    expect(isEventObject([1])).toBe(false);
    expect(isEventObject(42)).toBe(false);
  });
});

describe('khoảng chờ và phân vùng', () => {
  it('lượt 1, 2, 3, 4 chờ 1, 5, 15, 60 phút; sau đó giữ 60 phút', () => {
    expect([1, 2, 3, 4, 5, 9].map((attempt) => retryDelayMs(attempt, policy.delaysMs) / MINUTE)).toEqual([
      1, 5, 15, 60, 60, 60,
    ]);
  });

  it('mỗi mức chờ một phân vùng, mức cuối gom phần còn lại', () => {
    expect([1, 2, 3, 4, 5, 12].map((attempt) => retryPartition(attempt, 4))).toEqual([0, 1, 2, 3, 3, 3]);
    expect(retryPartition(3, 1)).toBe(0);
  });
});

describe('firstRetry / nextRetry', () => {
  it('lượt đầu hẹn sau 1 phút, giữ nguyên sự kiện gốc và khoá', () => {
    const envelope = firstRetry('customer-updated', 'KH0401', { customerCode: 'KH0401' }, 'ENOTFOUND', policy, T0);
    expect(envelope).toEqual({
      originalTopic: 'customer-updated',
      key: 'KH0401',
      payload: { customerCode: 'KH0401' },
      attempt: 1,
      firstFailedAt: '2026-11-28T10:00:00.000Z',
      notBefore: '2026-11-28T10:01:00.000Z',
      lastError: 'ENOTFOUND',
    });
    expect(msUntilDue(envelope, T0)).toBe(MINUTE);
    expect(msUntilDue(envelope, new Date('2026-11-28T10:02:00.000Z'))).toBeLessThan(0);
  });

  it('các lượt sau chờ lâu dần và ghi lỗi cuối', () => {
    const first = firstRetry('product-upserted', 'SP000001', {}, 'e1', policy, T0);
    const second = nextRetry(first, 'e2', policy, new Date(T0.getTime() + MINUTE));
    expect(second.kind).toBe('retry');
    if (second.kind !== 'retry') return;
    expect(second.envelope.attempt).toBe(2);
    expect(second.envelope.lastError).toBe('e2');
    expect(second.envelope.notBefore).toBe(new Date(T0.getTime() + 6 * MINUTE).toISOString());
    expect(second.envelope.firstFailedAt).toBe(first.firstFailedAt);
  });

  it('quá 24 giờ kể từ lần lỗi đầu thì sang hàng chết với lý do expired', () => {
    const old = { ...firstRetry('order-created', 'DH001430', {}, 'e', policy, T0), attempt: 27 };
    const result = nextRetry(old, 'vẫn lỗi', policy, new Date(T0.getTime() + 24 * 60 * MINUTE));
    expect(result.kind).toBe('dead');
    if (result.kind !== 'dead') return;
    expect(result.envelope).toMatchObject({
      originalTopic: 'order-created',
      key: 'DH001430',
      reason: 'expired',
      attempt: 28,
      lastError: 'vẫn lỗi',
    });
  });
});

describe('đọc phong bì', () => {
  it('đọc lại được phong bì đã ghi; phong bì hỏng thì null', () => {
    const envelope = firstRetry('user-registered', null, { a: 1 }, 'e', policy, T0);
    expect(parseRetryEnvelope(Buffer.from(JSON.stringify(envelope)))).toEqual(envelope);
    expect(parseRetryEnvelope(Buffer.from('không phải json'))).toBeNull();
    expect(parseRetryEnvelope(Buffer.from(JSON.stringify({ ...envelope, notBefore: 'x' })))).toBeNull();
    expect(parseRetryEnvelope(null)).toBeNull();
  });

  it('phong bì hàng chết giữ chủ đề gốc, khoá, nội dung để phát lại', () => {
    const dead = toDead(
      {
        originalTopic: 'product-upserted',
        key: 'SP000001',
        payload: { code: 'SP000001' },
        attempt: 1,
        firstFailedAt: T0.toISOString(),
      },
      'data-error',
      '23505',
      T0,
    );
    expect(parseDeadEnvelope(JSON.stringify(dead))).toEqual(dead);
    expect(parseDeadEnvelope('{}')).toBeNull();
  });

  it('phát lại: đối tượng thành JSON như ClientKafka của Nest, chuỗi giữ nguyên', () => {
    expect(originalValueOf({ code: 'SP000001' })).toBe('{"code":"SP000001"}');
    expect(originalValueOf('{hỏng')).toBe('{hỏng');
  });
});
