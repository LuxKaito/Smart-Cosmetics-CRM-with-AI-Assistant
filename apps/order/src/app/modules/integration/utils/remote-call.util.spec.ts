import { RpcException } from '@nestjs/microservices';
import { NEVER, of, throwError } from 'rxjs';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { callRemote, isServiceUnavailable } from './remote-call.util';

const clientReturning = (send: TcpClient['send']) => ({ send, emit: send }) as TcpClient;

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as RpcException).getError() as { code: string; statusCode: number; details?: unknown };
  }
  throw new Error('Lời gọi không ném lỗi');
};

describe('callRemote', () => {
  const options = { service: 'catalog', timeoutMs: 30, processId: 'p-1' };

  it('gửi { data, processId } và trả phần data của phản hồi', async () => {
    const send = jest.fn().mockReturnValue(of(Response.success([{ code: 'SP000001' }])));

    const result = await callRemote(clientReturning(send), 'catalog.product.get_by_codes', ['SP000001'], options);

    expect(send).toHaveBeenCalledWith('catalog.product.get_by_codes', { data: ['SP000001'], processId: 'p-1' });
    expect(result).toEqual([{ code: 'SP000001' }]);
  });

  it('dịch vụ kia không trả lời trong thời hạn: lỗi SERVICE_UNAVAILABLE 503', async () => {
    const error = await errorOf(
      callRemote(
        clientReturning(() => NEVER),
        'catalog.stock.reserve',
        {},
        options,
      ),
    );

    expect(error).toMatchObject({
      code: ERROR_CODE.SERVICE_UNAVAILABLE,
      statusCode: 503,
      details: { service: 'catalog' },
    });
  });

  it('không kết nối được: lỗi SERVICE_UNAVAILABLE 503, không lộ chi tiết kết nối', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3402'), { code: 'ECONNREFUSED' });
    const error = await errorOf(
      callRemote(
        clientReturning(() => throwError(() => refused)),
        'x',
        {},
        options,
      ),
    );

    expect(error).toMatchObject({ code: ERROR_CODE.SERVICE_UNAVAILABLE, statusCode: 503 });
    expect(JSON.stringify(error)).not.toContain('ECONNREFUSED');
  });

  it('lỗi nghiệp vụ của dịch vụ kia được giữ nguyên mã, status và details', async () => {
    const business = {
      code: ERROR_CODE.INSUFFICIENT_STOCK,
      statusCode: 400,
      message: 'x',
      details: { productCode: 'SP000001', available: 1 },
    };
    const error = await errorOf(
      callRemote(
        clientReturning(() => throwError(() => business)),
        'x',
        {},
        options,
      ),
    );

    expect(error).toMatchObject({
      code: ERROR_CODE.INSUFFICIENT_STOCK,
      statusCode: 400,
      details: { productCode: 'SP000001', available: 1 },
    });
  });

  it('lỗi không rõ dạng của dịch vụ kia (500 nội bộ) cũng coi là dịch vụ không sẵn sàng', async () => {
    const internal = { status: 'error', message: 'Internal server error' };
    const error = await errorOf(
      callRemote(
        clientReturning(() => throwError(() => internal)),
        'x',
        {},
        options,
      ),
    );

    expect(error.code).toBe(ERROR_CODE.SERVICE_UNAVAILABLE);
  });
});

describe('isServiceUnavailable', () => {
  it('nhận ra lỗi do callRemote ném khi dịch vụ kia không trả lời', async () => {
    const thrown = await callRemote(
      clientReturning(() => NEVER),
      'x',
      {},
      { service: 'catalog', timeoutMs: 10 },
    ).catch((error: unknown) => error);

    expect(isServiceUnavailable(thrown)).toBe(true);
    expect(isServiceUnavailable(new Error('khác'))).toBe(false);
  });
});
