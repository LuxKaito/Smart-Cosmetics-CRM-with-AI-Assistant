import { HttpStatus } from '@nestjs/common';
import { NEVER, of, throwError } from 'rxjs';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { BusinessError, isTransportError, tcpCall } from './tcp.util';

const clientOf = (reply: () => ReturnType<TcpClient['send']>): TcpClient =>
  ({ send: jest.fn(reply) }) as unknown as TcpClient;

describe('isTransportError', () => {
  it('nhận ra lỗi kết nối của Node, kể cả AggregateError gộp IPv4 và IPv6', () => {
    expect(isTransportError({ code: 'ECONNREFUSED' })).toBe(true);
    expect(isTransportError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransportError({ errors: [{ code: 'ECONNREFUSED' }, { code: 'ECONNREFUSED' }] })).toBe(true);
    expect(isTransportError({ message: 'Connection closed' })).toBe(true);
  });

  it('không coi lỗi nghiệp vụ của dịch vụ là lỗi kết nối', () => {
    expect(isTransportError({ code: 'EMAIL_EXISTS', statusCode: 409 })).toBe(false);
    expect(isTransportError(null)).toBe(false);
    expect(isTransportError('lỗi')).toBe(false);
  });
});

describe('tcpCall', () => {
  it('trả phần data của phản hồi', async () => {
    const client = clientOf(() => of({ code: 'OK', data: { id: 1 }, statusCode: 200 }) as never);
    await expect(tcpCall(client, 'p', { a: 1 }, 'pid')).resolves.toEqual({ id: 1 });
    expect(client.send).toHaveBeenCalledWith('p', { data: { a: 1 }, processId: 'pid' });
  });

  it('dịch vụ không chạy → 503 SERVICE_UNAVAILABLE thay vì 500', async () => {
    const client = clientOf(() => throwError(() => ({ code: 'ECONNREFUSED' })) as never);
    await expect(tcpCall(client, 'p', {})).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    });
  });

  it('dịch vụ không trả lời trong thời hạn → 503 SERVICE_UNAVAILABLE', async () => {
    const client = clientOf(() => NEVER as never);
    const error = await tcpCall(client, 'p', {}, undefined, 20).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BusinessError);
    expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', statusCode: HttpStatus.SERVICE_UNAVAILABLE });
  });

  it('lỗi nghiệp vụ của dịch vụ được ném nguyên dạng', async () => {
    const rpc = { code: 'EMAIL_EXISTS', statusCode: 409 };
    const client = clientOf(() => throwError(() => rpc) as never);
    await expect(tcpCall(client, 'p', {})).rejects.toBe(rpc);
  });
});
