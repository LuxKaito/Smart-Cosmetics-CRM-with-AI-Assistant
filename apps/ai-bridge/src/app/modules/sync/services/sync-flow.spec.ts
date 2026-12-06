import { ConfigService } from '@nestjs/config';
import { EachBatchPayload, KafkaMessage } from 'kafkajs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import {
  CustomerUpdatedEvent,
  OrderEvent,
  ProductUpsertedEvent,
  UserRegisteredEvent,
} from '@common/interfaces/queue/events.interface';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { ChatbotRepository } from '../repositories/chatbot.repository';
import { DeadEnvelope, RetryEnvelope } from '../utils/retry-policy.util';
import { ChatbotSyncService } from './chatbot-sync.service';
import { EventDeliveryService } from './event-delivery.service';
import { KgRefreshService } from './kg-refresh.service';
import { RetryConsumerService } from './retry-consumer.service';
import { RetryProcessorService } from './retry-processor.service';
import { StoreGateway } from './store.gateway';

const MINUTE = 60_000;

const configOf = (overrides: Record<string, unknown> = {}): ConfigService => {
  const values: Record<string, unknown> = {
    'BRIDGE_CONFIG.ONLY_CODES': [],
    'BRIDGE_CONFIG.ORDER_CHANNEL': 'Website',
    'BRIDGE_CONFIG.FRONTEND_URL': 'http://localhost:3000',
    'BRIDGE_CONFIG.MAX_ATTEMPTS': 3,
    'BRIDGE_CONFIG.RETRY_DELAY_MS': 0,
    'BRIDGE_CONFIG.INLINE_RETRY_BUDGET_MS': 15_000,
    'BRIDGE_CONFIG.ATTEMPT_TIMEOUT_MS': 10_000,
    'BRIDGE_CONFIG.RETRY_DELAYS_MS': [1, 5, 15, 60].map((minute) => minute * MINUTE),
    'BRIDGE_CONFIG.RETRY_MAX_AGE_MS': 24 * 60 * MINUTE,
    'BRIDGE_CONFIG.RETRY_GROUP_ID': 'ai-bridge-retry',
    ...overrides,
  };
  return { get: (key: string) => values[key] } as unknown as ConfigService;
};

/** Database chatbot đang dừng: pg báo ENOTFOUND vì tên chatbot-postgres biến mất khỏi mạng Docker. */
const dbDown = () => Object.assign(new Error('getaddrinfo ENOTFOUND chatbot-postgres'), { code: 'ENOTFOUND' });

const setup = (configOverrides: Record<string, unknown> = {}) => {
  const repository = {
    upsertCustomer: jest.fn(async () => 'inserted'),
    upsertProduct: jest.fn(async () => 'updated'),
    upsertOrder: jest.fn(),
  };
  const retries: RetryEnvelope[] = [];
  const deads: DeadEnvelope[] = [];
  const kafka = {
    publishRetry: jest.fn(async (envelope: RetryEnvelope) => void retries.push(envelope)),
    publishDead: jest.fn(async (envelope: DeadEnvelope) => void deads.push(envelope)),
  };
  const kg = { enqueue: jest.fn(), enqueueCustomer: jest.fn() };
  const store = { getCustomer: jest.fn(async () => null), getProduct: jest.fn(async () => null) };
  const config = configOf(configOverrides);

  const sync = new ChatbotSyncService(
    repository as unknown as ChatbotRepository,
    kg as unknown as KgRefreshService,
    config,
  );
  const delivery = new EventDeliveryService(sync, kafka as unknown as BridgeKafkaService, config);
  const processor = new RetryProcessorService(
    sync,
    store as unknown as StoreGateway,
    kafka as unknown as BridgeKafkaService,
    config,
  );
  const consumer = new RetryConsumerService(kafka as unknown as BridgeKafkaService, processor, config);
  return { repository, kafka, kg, store, sync, delivery, processor, consumer, retries, deads };
};

const registered: UserRegisteredEvent = {
  userId: '501',
  customerCode: 'KH0401',
  email: 'Lan.Nguyen@example.test',
  name: 'Nguyễn Thị Lan',
  phone: null,
  verifyUrl: 'http://localhost:3000/verify-email?token=x',
};

const product: ProductUpsertedEvent = {
  code: 'SP000001',
  name: 'Sữa rửa mặt',
  nameEn: null,
  brand: 'Cetaphil',
  origin: null,
  categoryGroup: null,
  category: null,
  skinType: null,
  salePrice: 199000,
  originalPrice: null,
  stockQuantity: 5,
  soldCount: 1,
  isActive: true,
  imageUrl: null,
};

/** Một lô của consumer hàng thử lại, ghi lại các lời gọi pause, resolveOffset. */
const batchOf = (messages: Array<Pick<KafkaMessage, 'offset' | 'value' | 'key'>>) => {
  const resume = jest.fn();
  const payload = {
    batch: { topic: KAFKA_TOPIC.AI_BRIDGE_RETRY, partition: 0, messages },
    resolveOffset: jest.fn(),
    heartbeat: jest.fn(async () => undefined),
    pause: jest.fn(() => resume),
    isRunning: () => true,
    isStale: () => false,
    commitOffsetsIfNecessary: jest.fn(async () => undefined),
  };
  return { payload, asKafka: payload as unknown as EachBatchPayload };
};

const messageOf = (envelope: RetryEnvelope, offset = '0') => ({
  offset,
  key: Buffer.from(envelope.key ?? ''),
  value: Buffer.from(JSON.stringify(envelope)),
});

afterEach(() => jest.restoreAllMocks());

describe('Database chatbot sập rồi sống lại: sự kiện vẫn được ghi qua ai-bridge.retry', () => {
  it('lỗi tạm thời -> hàng thử lại; chưa tới hạn thì dừng phân vùng; tới hạn thì ghi được', async () => {
    const { repository, delivery, consumer, retries, deads } = setup();
    repository.upsertCustomer
      .mockRejectedValueOnce(dbDown())
      .mockRejectedValueOnce(dbDown())
      .mockRejectedValueOnce(dbDown());

    // 1. Consumer chính: thử 3 lần trong hàm xử lý, vẫn lỗi -> đưa sang ai-bridge.retry rồi trả về (không ném lỗi).
    await expect(delivery.deliver(KAFKA_TOPIC.USER_REGISTERED, registered, 'KH0401')).resolves.toBeUndefined();
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(3);
    expect(retries).toHaveLength(1);
    expect(retries[0]).toMatchObject({
      originalTopic: 'user-registered',
      key: 'KH0401',
      attempt: 1,
      payload: registered,
    });
    expect(retries[0].lastError).toContain('ENOTFOUND');
    expect(deads).toHaveLength(0);

    // 2. Consumer hàng thử lại nhận ngay: chưa tới hạn (1 phút) -> dừng phân vùng, KHÔNG đánh dấu offset.
    const early = batchOf([messageOf(retries[0])]);
    await consumer.onBatch(early.asKafka);
    expect(early.payload.pause).toHaveBeenCalledTimes(1);
    expect(early.payload.resolveOffset).not.toHaveBeenCalled();
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(3);

    // 3. Sau khi resume (đã tới hạn) database đã sống lại: ghi được, đánh dấu offset, không sinh lượt thử mới.
    const due = { ...retries[0], notBefore: new Date(Date.now() - 1000).toISOString() };
    const later = batchOf([messageOf(due)]);
    await consumer.onBatch(later.asKafka);
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(4);
    expect(repository.upsertCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ customer_id: 'KH0401', full_name: 'Nguyễn Thị Lan' }),
    );
    expect(later.payload.resolveOffset).toHaveBeenCalledWith('0');
    expect(later.payload.pause).not.toHaveBeenCalled();
    expect(retries).toHaveLength(1);
    expect(deads).toHaveLength(0);
    consumer.onModuleDestroy();
  });

  it('ghi lại vẫn lỗi: hẹn lượt sau lâu hơn (5 phút), quá 24 giờ thì sang ai-bridge.dead', async () => {
    const { repository, processor, retries, deads } = setup({ 'BRIDGE_CONFIG.MAX_ATTEMPTS': 1 });
    repository.upsertCustomer.mockRejectedValue(dbDown());
    const envelope: RetryEnvelope = {
      originalTopic: 'user-registered',
      key: 'KH0401',
      payload: registered,
      attempt: 1,
      firstFailedAt: new Date(Date.now() - MINUTE).toISOString(),
      notBefore: new Date().toISOString(),
      lastError: 'ENOTFOUND',
    };

    await expect(processor.handle(envelope)).resolves.toBe('retry');
    expect(retries[0].attempt).toBe(2);
    expect(new Date(retries[0].notBefore).getTime() - Date.now()).toBeGreaterThan(4 * MINUTE);

    const old = { ...envelope, attempt: 30, firstFailedAt: new Date(Date.now() - 25 * 60 * MINUTE).toISOString() };
    await expect(processor.handle(old)).resolves.toBe('dead');
    expect(deads[0]).toMatchObject({
      reason: 'expired',
      originalTopic: 'user-registered',
      key: 'KH0401',
      payload: registered,
    });
  });

  it('ghi lại dùng dữ liệu mới nhất của nguồn (không kéo lùi tên đã sửa sau đó)', async () => {
    const { repository, store, processor } = setup();
    store.getCustomer.mockResolvedValueOnce({
      customerCode: 'KH0401',
      email: 'lan@example.test',
      name: 'Nguyễn Thị Lan (mới)',
      phone: '0901234567',
    } as never);
    const envelope: RetryEnvelope = {
      originalTopic: 'customer-updated',
      key: 'KH0401',
      payload: { customerCode: 'KH0401', email: 'lan@example.test', name: 'Tên cũ', phone: null },
      attempt: 1,
      firstFailedAt: new Date().toISOString(),
      notBefore: new Date().toISOString(),
      lastError: 'e',
    };
    await expect(processor.handle(envelope)).resolves.toBe('done');
    expect(repository.upsertCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ full_name: 'Nguyễn Thị Lan (mới)', phone: '0901234567' }),
    );
  });
});

describe('Lỗi dữ liệu: sang thẳng ai-bridge.dead, sự kiện sau vẫn chạy', () => {
  it('vi phạm ràng buộc không thử lại; sự kiện kế tiếp vẫn được ghi', async () => {
    const { repository, delivery, retries, deads } = setup();
    repository.upsertProduct.mockRejectedValueOnce(
      Object.assign(new Error('violates check constraint'), { code: '23514' }),
    );

    await delivery.deliver(KAFKA_TOPIC.PRODUCT_UPSERTED, product, 'SP000001');
    expect(repository.upsertProduct).toHaveBeenCalledTimes(1);
    expect(deads).toHaveLength(1);
    expect(deads[0]).toMatchObject({
      reason: 'data-error',
      originalTopic: 'product-upserted',
      key: 'SP000001',
      payload: product,
    });
    expect(retries).toHaveLength(0);

    await delivery.deliver(KAFKA_TOPIC.PRODUCT_UPSERTED, { ...product, code: 'SP000002' }, 'SP000002');
    expect(repository.upsertProduct).toHaveBeenLastCalledWith(expect.objectContaining({ product_id: 'SP000002' }));
    expect(deads).toHaveLength(1);
  });

  it('sự kiện không đọc được (JSON hỏng) sang thẳng ai-bridge.dead, không ghi gì', async () => {
    const { repository, delivery, deads } = setup();
    await delivery.deliver(KAFKA_TOPIC.CUSTOMER_UPDATED, '{"customerCode": "KH04', 'KH0401');
    expect(deads[0]).toMatchObject({
      reason: 'unparseable',
      originalTopic: 'customer-updated',
      payload: '{"customerCode": "KH04',
    });
    expect(repository.upsertCustomer).not.toHaveBeenCalled();
  });

  it('tài khoản nhân viên (không có mã KH) vẫn chỉ là bỏ qua, không vào hàng chết', async () => {
    const { delivery, deads, retries } = setup();
    await delivery.deliver(KAFKA_TOPIC.USER_REGISTERED, { ...registered, customerCode: null }, null);
    expect(deads).toHaveLength(0);
    expect(retries).toHaveLength(0);
  });

  it('phong bì hỏng trong hàng thử lại sang hàng chết và không chặn phân vùng', async () => {
    const { consumer, deads } = setup();
    const { payload, asKafka } = batchOf([{ offset: '7', key: null, value: Buffer.from('rác') }]);
    await consumer.onBatch(asKafka);
    expect(deads[0]).toMatchObject({ reason: 'unparseable' });
    expect(payload.resolveOffset).toHaveBeenCalledWith('7');
  });
});

describe('Không phát được sang Kafka thì không được mất sự kiện', () => {
  it('ném lỗi để Kafka giao lại chính sự kiện đó (offset không được commit)', async () => {
    const { repository, kafka, delivery } = setup({ 'BRIDGE_CONFIG.MAX_ATTEMPTS': 1 });
    repository.upsertCustomer.mockRejectedValue(dbDown());
    kafka.publishRetry.mockRejectedValueOnce(new Error('KafkaJSConnectionError'));
    await expect(delivery.deliver(KAFKA_TOPIC.USER_REGISTERED, registered, 'KH0401')).rejects.toThrow(
      'KafkaJSConnectionError',
    );
  });
});

describe('Ngân sách thử lại trong hàm xử lý', () => {
  it('không bắt đầu lần thử có thể vượt 15 giây (mỗi lần ghi có thể chạy tới statement_timeout 10 giây)', async () => {
    const { repository, sync } = setup();
    let clock = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    repository.upsertCustomer.mockImplementation(async () => {
      clock += 6_000; // lần ghi treo 6 giây rồi lỗi
      throw dbDown();
    });
    await expect(sync.apply(KAFKA_TOPIC.USER_REGISTERED, registered)).resolves.toMatchObject({ kind: 'retry' });
    // 6 giây đã dùng + 10 giây của một lần nữa > 15 giây: chỉ thử một lần.
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(1);
  });

  it('vừa phải chuyển một sự kiện sang hàng thử lại thì sự kiện kế chỉ thử một lần (chatbot đang sập)', async () => {
    const { repository, sync } = setup();
    repository.upsertCustomer.mockRejectedValue(dbDown());
    await sync.apply(KAFKA_TOPIC.USER_REGISTERED, registered);
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(3);
    await sync.apply(KAFKA_TOPIC.USER_REGISTERED, { ...registered, customerCode: 'KH0402' });
    expect(repository.upsertCustomer).toHaveBeenCalledTimes(4);
  });
});

describe('Khách vừa xác thực email', () => {
  const verified: CustomerUpdatedEvent = {
    customerCode: 'KH0401',
    email: 'Lan@Example.Test',
    name: 'Lan',
    phone: null,
  };

  it('chỉ ghi dòng khách (email viết thường); thư lịch hẹn dùng email tài khoản, không còn email thông báo riêng', async () => {
    const { repository, sync } = setup();
    await expect(sync.apply(KAFKA_TOPIC.CUSTOMER_UPDATED, verified)).resolves.toEqual({
      kind: 'done',
      outcome: 'inserted',
    });
    expect(repository.upsertCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ customer_id: 'KH0401', email: 'lan@example.test' }),
    );
  });
});

describe('Sản phẩm', () => {
  it('ghi link cửa hàng và xếp mã vào hàng chờ cập nhật đồ thị khi có đổi', async () => {
    const { repository, kg, sync } = setup();
    await sync.apply(KAFKA_TOPIC.PRODUCT_UPSERTED, product);
    expect(repository.upsertProduct).toHaveBeenCalledWith(
      expect.objectContaining({ product_url: 'http://localhost:3000/products/SP000001' }),
    );
    expect(kg.enqueue).toHaveBeenCalledWith('SP000001');

    repository.upsertProduct.mockResolvedValueOnce('unchanged');
    await sync.apply(KAFKA_TOPIC.PRODUCT_UPSERTED, product);
    expect(kg.enqueue).toHaveBeenCalledTimes(1);
  });
});

describe('Khách và đơn hàng: xếp mã khách vào hàng chờ cập nhật đồ thị (node Customer, Order, PURCHASED)', () => {
  const order: OrderEvent = {
    orderCode: 'DH001430',
    customerCode: 'KH0401',
    customerName: 'Nguyễn Thị Lan',
    customerEmail: 'lan@example.test',
    status: ORDER_STATUS.DELIVERED,
    paymentMethod: PAYMENT_METHOD.COD,
    paymentStatus: PAYMENT_STATUS.PAID,
    refundRequired: false,
    items: [{ productCode: 'SP000001', name: 'Sữa rửa mặt', quantity: 1, unitPrice: 199000, lineTotal: 199000 }],
    subtotal: 199000,
    discount: 0,
    shippingFee: 0,
    totalAmount: 199000,
    voucherCode: null,
    shippingAddress: '12 Lê Lợi',
    createdAt: '2026-12-01T03:00:00.000Z',
  } as OrderEvent;

  it('khách mới hoặc đổi thông tin thì xếp mã khách; không đổi thì không', async () => {
    const { repository, kg, sync } = setup();
    await sync.apply(KAFKA_TOPIC.USER_REGISTERED, registered);
    expect(kg.enqueueCustomer).toHaveBeenCalledWith('KH0401');
    repository.upsertCustomer.mockResolvedValueOnce('unchanged');
    await sync.apply(KAFKA_TOPIC.USER_REGISTERED, registered);
    expect(kg.enqueueCustomer).toHaveBeenCalledTimes(1);
  });

  it('đơn ghi được thì xếp mã khách của đơn; đơn của khách khác (mismatch) hay cũ (stale) thì không', async () => {
    const { repository, kg, sync } = setup();
    repository.upsertOrder.mockResolvedValueOnce({
      outcome: 'updated',
      missingProducts: [],
      itemsAdded: 0,
      aggregatesUpdated: true,
    });
    await sync.apply(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order);
    expect(kg.enqueueCustomer).toHaveBeenCalledWith('KH0401');
    for (const outcome of ['mismatch', 'stale', 'unchanged']) {
      repository.upsertOrder.mockResolvedValueOnce({
        outcome,
        missingProducts: [],
        itemsAdded: 0,
        aggregatesUpdated: false,
      });
      await sync.apply(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order);
    }
    expect(kg.enqueueCustomer).toHaveBeenCalledTimes(1);
  });
});
