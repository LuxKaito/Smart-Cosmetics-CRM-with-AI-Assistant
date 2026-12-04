import { Logger } from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { Observable, of, throwError } from 'rxjs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { KafkaService } from './kafka.service';

/**
 * ClientKafka giữ lại promise kết nối đầu tiên: dịch vụ khởi động trước Kafka thì mọi lần phát sau đều trả lại đúng lỗi
 * cũ. Giả lập điều đó bằng một client chỉ phát được sau khi close() xoá kết nối hỏng.
 */
const stuckClient = (opts: { healsAfterClose: boolean }) => {
  let broken = true;
  const client = {
    connect: jest.fn(async () => {
      if (broken) throw new Error('connect ECONNREFUSED 172.18.0.5:19092');
    }),
    close: jest.fn(async () => {
      if (opts.healsAfterClose) broken = false;
    }),
    emit: jest.fn((): Observable<unknown> =>
      broken ? throwError(() => new Error('connect ECONNREFUSED 172.18.0.5:19092')) : of(undefined),
    ),
  };
  return client;
};

describe('KafkaService', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('kết nối lúc khởi động lỗi thì bỏ kết nối hỏng, không làm dịch vụ dừng', async () => {
    const client = stuckClient({ healsAfterClose: true });
    const service = new KafkaService(client as unknown as ClientKafka);

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it('phát lỗi vì kết nối hỏng thì kết nối lại và phát lại một lần', async () => {
    const client = stuckClient({ healsAfterClose: true });
    const service = new KafkaService(client as unknown as ClientKafka);

    await expect(service.emit(KAFKA_TOPIC.ORDER_CREATED, { orderCode: 'DH001617' }, 'DH001617')).resolves.toBe(true);
    expect(client.close).toHaveBeenCalledTimes(1);
    expect(client.emit).toHaveBeenCalledTimes(2);
    expect(client.emit).toHaveBeenLastCalledWith(KAFKA_TOPIC.ORDER_CREATED, {
      key: 'DH001617',
      value: { orderCode: 'DH001617' },
    });
  });

  it('Kafka vẫn không tới được thì trả false, lần phát sau lại thử kết nối mới', async () => {
    const client = stuckClient({ healsAfterClose: false });
    const service = new KafkaService(client as unknown as ClientKafka);

    await expect(service.emit(KAFKA_TOPIC.ORDER_CREATED, { orderCode: 'DH1' })).resolves.toBe(false);
    await expect(service.emit(KAFKA_TOPIC.ORDER_CREATED, { orderCode: 'DH2' })).resolves.toBe(false);
    expect(client.close).toHaveBeenCalledTimes(4);
    expect(client.emit).toHaveBeenCalledTimes(4);
  });

  it('phát thành công thì không đụng tới kết nối', async () => {
    const client = stuckClient({ healsAfterClose: true });
    await client.close();
    client.close.mockClear();
    const service = new KafkaService(client as unknown as ClientKafka);

    await expect(service.emit(KAFKA_TOPIC.ORDER_CREATED, { orderCode: 'DH1' })).resolves.toBe(true);
    expect(client.close).not.toHaveBeenCalled();
    expect(client.emit).toHaveBeenCalledTimes(1);
  });
});
