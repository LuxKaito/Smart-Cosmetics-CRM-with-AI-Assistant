import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import {
  AUTHORIZER_GRPC_SERVICE,
  VerifyUserTokenRequest,
  VerifyUserTokenResult,
} from '@common/interfaces/grpc/authorizer';
import { GrpcResponse } from '@common/interfaces/grpc/common/response.interface';
import { AuthorizerService } from '../services/authorizer.service';

@Controller()
export class AuthorizerGrpcController {
  constructor(private readonly authorizerService: AuthorizerService) {}

  /**
   * Token sai hay hết hạn KHÔNG phải lỗi gRPC: trả `valid = false` kèm lý do. Lỗi gRPC chỉ xảy ra khi hạ tầng hỏng
   * (không gọi được Keycloak hay user-access), để Guard phân biệt 401 với 503.
   */
  @GrpcMethod(AUTHORIZER_GRPC_SERVICE, 'verifyUserToken')
  async verifyUserToken(request: VerifyUserTokenRequest): Promise<GrpcResponse<VerifyUserTokenResult>> {
    return GrpcResponse.success(await this.authorizerService.verifyUserToken(request.token, request.processId));
  }
}
