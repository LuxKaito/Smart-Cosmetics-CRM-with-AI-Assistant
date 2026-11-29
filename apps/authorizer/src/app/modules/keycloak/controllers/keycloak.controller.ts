import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { SecureTcpLoggingInterceptor } from '@common/guards/secure-tcp-logging.interceptor';
import {
  CreateKeycloakUserTcpRequest,
  CreateKeycloakUserTcpResponse,
  DeleteKeycloakUserTcpRequest,
  KeycloakOperationTcpResponse,
  ResetKeycloakPasswordTcpRequest,
  SetKeycloakUserEnabledTcpRequest,
  UpdateKeycloakUserTcpRequest,
} from '@common/interfaces/tcp/authorizer';
import { Request } from '@common/interfaces/tcp/common/request.interface';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { AuthorizerService } from '../../authorizer/services/authorizer.service';
import { SessionRevocationService } from '../../authorizer/services/session-revocation.service';
import { KeycloakHttpService } from '../services/keycloak-http.service';

/** Quản lý người dùng trên Keycloak thay cho user-access (mục 4.3 của thiết kế). Mọi thao tác gọi lặp lại được. */
@Controller()
@UseInterceptors(SecureTcpLoggingInterceptor)
export class KeycloakController {
  constructor(
    private readonly keycloak: KeycloakHttpService,
    private readonly revocation: SessionRevocationService,
    private readonly authorizer: AuthorizerService,
  ) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.KEYCLOAK.CREATE_USER)
  async createUser(
    @Payload() request: Request<CreateKeycloakUserTcpRequest>,
  ): Promise<Response<CreateKeycloakUserTcpResponse>> {
    const { email, name, password, emailVerified, enabled = true } = request.data;
    const keycloakUserId = await this.keycloak.createUser({ email, name, password, emailVerified, enabled });
    return Response.success({ keycloakUserId });
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.KEYCLOAK.DELETE_USER)
  async deleteUser(
    @Payload() request: Request<DeleteKeycloakUserTcpRequest>,
  ): Promise<Response<KeycloakOperationTcpResponse>> {
    await this.keycloak.deleteUser(request.data.keycloakUserId);
    await this.revocation.bumpGeneration(request.data.keycloakUserId);
    return Response.success({ done: true });
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.KEYCLOAK.UPDATE_USER)
  async updateUser(
    @Payload() request: Request<UpdateKeycloakUserTcpRequest>,
  ): Promise<Response<KeycloakOperationTcpResponse>> {
    const { keycloakUserId, name, emailVerified } = request.data;
    await this.keycloak.updateUser(keycloakUserId, { name, emailVerified });
    await this.revocation.bumpGeneration(keycloakUserId);
    return Response.success({ done: true });
  }

  /**
   * Khoá: tắt tài khoản ở Keycloak (không đăng nhập, không làm mới phiên được nữa) và đăng xuất mọi phiên.
   * Access token đang lưu hành vẫn qua được kiểm chữ ký cho tới khi hết hạn, nên đổi thế hệ đệm để Guard hỏi lại
   * và thấy `isBlocked` → 403 USER_BLOCKED ngay ở yêu cầu kế tiếp.
   */
  @MessagePattern(TCP_REQUEST_MESSAGE.KEYCLOAK.SET_ENABLED)
  async setEnabled(
    @Payload() request: Request<SetKeycloakUserEnabledTcpRequest>,
  ): Promise<Response<KeycloakOperationTcpResponse>> {
    const { keycloakUserId, enabled } = request.data;
    await this.keycloak.updateUser(keycloakUserId, { enabled });
    if (!enabled) await this.keycloak.logoutAllSessions(keycloakUserId);
    await this.revocation.bumpGeneration(keycloakUserId);
    return Response.success({ done: true });
  }

  /** Quên mật khẩu: đặt mật khẩu mới, đăng xuất mọi phiên (thu hồi cả access token), đặt cờ email đã xác thực. */
  @MessagePattern(TCP_REQUEST_MESSAGE.KEYCLOAK.RESET_PASSWORD)
  async resetPassword(
    @Payload() request: Request<ResetKeycloakPasswordTcpRequest>,
  ): Promise<Response<KeycloakOperationTcpResponse>> {
    await this.authorizer.resetPassword(request.data);
    return Response.success({ done: true });
  }
}
