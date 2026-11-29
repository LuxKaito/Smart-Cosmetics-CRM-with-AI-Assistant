import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { ERROR_CODE, isErrorCode } from '@common/constants/enum/error-code.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import {
  CreateKeycloakUserTcpRequest,
  CreateKeycloakUserTcpResponse,
  DeleteKeycloakUserTcpRequest,
  InvalidateUserTcpRequest,
  KeycloakOperationTcpResponse,
  ResetKeycloakPasswordTcpRequest,
  SetKeycloakUserEnabledTcpRequest,
  UpdateKeycloakUserTcpRequest,
} from '@common/interfaces/tcp/authorizer';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { rpcError } from '@common/utils/rpc.util';

const AUTHORIZER_TIMEOUT_MS = 15_000;

/**
 * Lời gọi TCP từ user-access sang authorizer để quản lý tài khoản ở Keycloak (mục 4.3 của thiết kế).
 * Lỗi nghiệp vụ của authorizer (ví dụ EMAIL_EXISTS) được ném lại nguyên dạng để BFF nhận đúng mã;
 * lỗi kết nối thành SERVICE_UNAVAILABLE.
 */
@Injectable()
export class AuthorizerClientService {
  private readonly logger = new Logger(AuthorizerClientService.name);

  constructor(@Inject(TCP_SERVICES.AUTHORIZER_SERVICE) private readonly client: TcpClient) {}

  private async call<TResult, TInput>(pattern: string, data: TInput, processId?: string): Promise<TResult> {
    try {
      const response = await firstValueFrom(
        this.client.send<TResult, TInput>(pattern, { data, processId }).pipe(timeout(AUTHORIZER_TIMEOUT_MS)),
      );
      return response.data as TResult;
    } catch (error) {
      if (isErrorCode((error as { code?: unknown } | null)?.code)) throw new RpcException(error as object);
      this.logger.error(
        `Không gọi được authorizer (${pattern}): ${(error as Error)?.message ?? JSON.stringify(error)}`,
      );
      throw rpcError(ERROR_CODE.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  async createUser(input: CreateKeycloakUserTcpRequest, processId?: string): Promise<string> {
    const result = await this.call<CreateKeycloakUserTcpResponse, CreateKeycloakUserTcpRequest>(
      TCP_REQUEST_MESSAGE.KEYCLOAK.CREATE_USER,
      input,
      processId,
    );
    return result.keycloakUserId;
  }

  /** Hoàn tác của `createUser`. Gọi lặp lại được: tài khoản không còn thì authorizer vẫn báo thành công. */
  async deleteUser(keycloakUserId: string, processId?: string): Promise<void> {
    await this.call<KeycloakOperationTcpResponse, DeleteKeycloakUserTcpRequest>(
      TCP_REQUEST_MESSAGE.KEYCLOAK.DELETE_USER,
      { keycloakUserId },
      processId,
    );
  }

  async updateUser(input: UpdateKeycloakUserTcpRequest, processId?: string): Promise<void> {
    await this.call<KeycloakOperationTcpResponse, UpdateKeycloakUserTcpRequest>(
      TCP_REQUEST_MESSAGE.KEYCLOAK.UPDATE_USER,
      input,
      processId,
    );
  }

  async setEnabled(keycloakUserId: string, enabled: boolean, processId?: string): Promise<void> {
    await this.call<KeycloakOperationTcpResponse, SetKeycloakUserEnabledTcpRequest>(
      TCP_REQUEST_MESSAGE.KEYCLOAK.SET_ENABLED,
      { keycloakUserId, enabled },
      processId,
    );
  }

  /** Quên mật khẩu: đặt mật khẩu mới ở Keycloak, đăng xuất mọi phiên. Gọi lặp lại được. */
  async resetPassword(input: ResetKeycloakPasswordTcpRequest, processId?: string): Promise<void> {
    await this.call<KeycloakOperationTcpResponse, ResetKeycloakPasswordTcpRequest>(
      TCP_REQUEST_MESSAGE.KEYCLOAK.RESET_PASSWORD,
      input,
      processId,
    );
  }

  /** Xoá kết quả xác thực đã lưu đệm để vai trò, quyền, hồ sơ mới có hiệu lực ngay ở yêu cầu kế tiếp. */
  async invalidate(keycloakUserId: string, processId?: string): Promise<void> {
    await this.call<KeycloakOperationTcpResponse, InvalidateUserTcpRequest>(
      TCP_REQUEST_MESSAGE.AUTHORIZER.INVALIDATE_USER,
      { keycloakUserId },
      processId,
    );
  }

  /** Như `fn` nhưng lỗi chỉ được ghi log. Dùng cho bước đồng bộ phụ sau khi dữ liệu gốc đã ghi xong. */
  async bestEffort(description: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      const payload = (error as { getError?: () => unknown }).getError?.() ?? (error as Error)?.message;
      this.logger.error(`${description} thất bại: ${JSON.stringify(payload)}`);
    }
  }
}
