import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { SecureTcpLoggingInterceptor } from '@common/guards/secure-tcp-logging.interceptor';
import {
  ChangePasswordTcpRequest,
  ChangePasswordTcpResponse,
  GoogleAuthUrlTcpRequest,
  GoogleAuthUrlTcpResponse,
  GoogleExchangeCodeTcpRequest,
  GoogleExchangeCodeTcpResponse,
  InvalidateUserTcpRequest,
  KeycloakOperationTcpResponse,
  LoginTcpRequest,
  LoginTcpResponse,
  LogoutTcpRequest,
  LogoutTcpResponse,
  RefreshTcpRequest,
  RefreshTcpResponse,
} from '@common/interfaces/tcp/authorizer';
import { Request } from '@common/interfaces/tcp/common/request.interface';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  CreateChatbotTokenTcpRequest,
  CreateChatbotTokenTcpResponse,
} from '@common/interfaces/tcp/contracts/authorizer.contract';
import { AuthorizerService } from '../services/authorizer.service';

@Controller()
@UseInterceptors(SecureTcpLoggingInterceptor)
export class AuthorizerController {
  constructor(private readonly authorizerService: AuthorizerService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.LOGIN)
  async login(@Payload() request: Request<LoginTcpRequest>): Promise<Response<LoginTcpResponse>> {
    return Response.success(await this.authorizerService.login(request.data, request.processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.REFRESH)
  async refresh(@Payload() request: Request<RefreshTcpRequest>): Promise<Response<RefreshTcpResponse>> {
    return Response.success(await this.authorizerService.refresh(request.data?.refreshToken, request.processId));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.LOGOUT)
  async logout(@Payload() request: Request<LogoutTcpRequest>): Promise<Response<LogoutTcpResponse>> {
    return Response.success(await this.authorizerService.logout(request.data ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.CHANGE_PASSWORD)
  async changePassword(
    @Payload() request: Request<ChangePasswordTcpRequest>,
  ): Promise<Response<ChangePasswordTcpResponse>> {
    return Response.success(await this.authorizerService.changePassword(request.data));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.INVALIDATE_USER)
  async invalidateUser(
    @Payload() request: Request<InvalidateUserTcpRequest>,
  ): Promise<Response<KeycloakOperationTcpResponse>> {
    await this.authorizerService.invalidateUser(request.data);
    return Response.success({ done: true });
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.GOOGLE_AUTH_URL)
  googleAuthUrl(@Payload() request: Request<GoogleAuthUrlTcpRequest>): Response<GoogleAuthUrlTcpResponse> {
    return Response.success(this.authorizerService.googleAuthUrl(request.data));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.GOOGLE_EXCHANGE_CODE)
  async googleExchangeCode(
    @Payload() request: Request<GoogleExchangeCodeTcpRequest>,
  ): Promise<Response<GoogleExchangeCodeTcpResponse>> {
    return Response.success(await this.authorizerService.googleExchangeCode(request.data));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.AUTHORIZER.CREATE_CHATBOT_TOKEN)
  createChatbotToken(
    @Payload() request: Request<CreateChatbotTokenTcpRequest>,
  ): Response<CreateChatbotTokenTcpResponse> {
    return Response.success(this.authorizerService.createChatbotToken(request.data));
  }
}
