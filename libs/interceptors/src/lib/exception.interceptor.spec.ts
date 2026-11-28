import { BadRequestException, CallHandler, ExecutionContext, HttpException } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { MetadataKeys } from '@common/constants/common.constant';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { ExceptionInterceptor } from './exception.interceptor';

const contextOf = (request: Record<string, unknown>) =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

const run = (handler: CallHandler) => {
  const request = { [MetadataKeys.PROCESS_ID]: 'p-1', [MetadataKeys.START_TIME]: Date.now() };
  return firstValueFrom(new ExceptionInterceptor().intercept(contextOf(request), handler));
};

const failure = async (error: unknown): Promise<HttpException> => {
  try {
    await run({ handle: () => throwError(() => error) });
  } catch (thrown) {
    return thrown as HttpException;
  }
  throw new Error('Interceptor không ném lỗi');
};

describe('ExceptionInterceptor', () => {
  it('gắn success, processID và duration vào phản hồi thành công', async () => {
    const result = await run({ handle: () => of(new ResponseDto({ data: { id: 1 } })) });

    expect(result).toMatchObject({ success: true, data: { id: 1 }, processID: 'p-1' });
    expect(result.duration).toMatch(/^\d+ ms$/);
  });

  it('đổi lỗi nghiệp vụ từ dịch vụ thành khuôn lỗi với thông báo tiếng Việt và đúng HTTP status', async () => {
    const thrown = await failure({ code: ERROR_CODE.PRODUCT_NOT_FOUND, statusCode: 404, message: 'PRODUCT_NOT_FOUND' });

    expect(thrown.getStatus()).toBe(404);
    expect(thrown.getResponse()).toMatchObject({
      success: false,
      message: 'Không tìm thấy sản phẩm.',
      data: { code: ERROR_CODE.PRODUCT_NOT_FOUND },
    });
  });

  it('đưa danh sách lỗi của ValidationPipe vào data.details', async () => {
    const thrown = await failure(new BadRequestException(['limit must not be greater than 100']));

    expect(thrown.getStatus()).toBe(400);
    expect(thrown.getResponse()).toMatchObject({
      success: false,
      data: { code: ERROR_CODE.VALIDATION_ERROR, details: ['limit must not be greater than 100'] },
    });
  });

  it('không để lộ chi tiết của lỗi không lường trước', async () => {
    const thrown = await failure(new Error('connect ECONNREFUSED 127.0.0.1:5434'));

    expect(thrown.getStatus()).toBe(500);
    expect(thrown.getResponse()).toMatchObject({
      success: false,
      message: 'Đã xảy ra lỗi hệ thống.',
      data: { code: ERROR_CODE.INTERNAL_ERROR },
    });
    expect(JSON.stringify(thrown.getResponse())).not.toContain('ECONNREFUSED');
  });
});
