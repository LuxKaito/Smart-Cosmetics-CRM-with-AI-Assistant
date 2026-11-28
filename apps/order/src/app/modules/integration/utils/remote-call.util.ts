import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { ERROR_CODE, isErrorCode } from '@common/constants/enum/error-code.enum';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { rpcError, RpcErrorPayload } from '@common/utils/rpc.util';

export interface RemoteCallOptions {
  /** Tên dịch vụ được gọi, chỉ để ghi vào details của lỗi. */
  service: string;
  /** Quá thời hạn này mà chưa có phản hồi thì coi như dịch vụ kia không trả lời. */
  timeoutMs: number;
  processId?: string;
}

/** Lỗi nghiệp vụ ném bằng rpcError() ở dịch vụ kia, đi qua TCP về dưới dạng đối tượng thường. */
const isBusinessError = (error: unknown): error is RpcErrorPayload => {
  const candidate = error as Partial<RpcErrorPayload> | null;
  return (
    !!candidate &&
    typeof candidate === 'object' &&
    isErrorCode(candidate.code) &&
    typeof candidate.statusCode === 'number'
  );
};

/**
 * Mọi lời gọi TCP từ order sang dịch vụ khác đi qua hàm này để luôn có thời hạn chờ.
 * - Có phản hồi: trả phần `data`.
 * - Dịch vụ kia báo lỗi nghiệp vụ (ví dụ INSUFFICIENT_STOCK): ném lại nguyên mã, status, details.
 * - Hết thời hạn, không kết nối được, hoặc lỗi không rõ dạng: ném SERVICE_UNAVAILABLE 503. Khi đó KHÔNG biết
 *   dịch vụ kia đã thực hiện hay chưa, nên bên gọi phải coi kết quả là chưa rõ (saga hoàn tác cả bước này).
 */
export const callRemote = async <TResult, TInput = unknown>(
  client: TcpClient,
  pattern: string,
  data: TInput,
  options: RemoteCallOptions,
): Promise<TResult> => {
  try {
    const response = await firstValueFrom(
      client.send<TResult, TInput>(pattern, { data, processId: options.processId }).pipe(timeout(options.timeoutMs)),
    );
    return response.data as TResult;
  } catch (error) {
    if (isBusinessError(error)) throw new RpcException(error);
    throw rpcError(ERROR_CODE.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, { service: options.service });
  }
};

/** Lỗi có phải do dịch vụ kia không trả lời (khác với lỗi nghiệp vụ) hay không. */
export const isServiceUnavailable = (error: unknown): boolean => {
  if (!(error instanceof RpcException)) return false;
  const payload = error.getError() as Partial<RpcErrorPayload>;
  return payload?.code === ERROR_CODE.SERVICE_UNAVAILABLE;
};

/** Mã lỗi nghiệp vụ của một lỗi bất kỳ; null nếu không phải lỗi nghiệp vụ. */
export const errorCodeOf = (error: unknown): string | null => {
  if (error instanceof RpcException) {
    const payload = error.getError() as Partial<RpcErrorPayload>;
    return typeof payload?.code === 'string' ? payload.code : null;
  }
  return null;
};
