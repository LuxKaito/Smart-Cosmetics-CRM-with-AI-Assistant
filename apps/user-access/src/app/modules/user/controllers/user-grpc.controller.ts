import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { GrpcResponse } from '@common/interfaces/grpc/common/response.interface';
import { AuthUserGrpc, GetByKeycloakIdRequest, USER_ACCESS_GRPC_SERVICE } from '@common/interfaces/grpc/user-access';
import { UserService } from '../services/user.service';

@Controller()
export class UserGrpcController {
  constructor(private readonly userService: UserService) {}

  /** Authorizer gọi ở mỗi lần xác minh token. Không có hồ sơ là một kết quả hợp lệ (mã USER_NOT_FOUND), không phải lỗi gRPC. */
  @GrpcMethod(USER_ACCESS_GRPC_SERVICE, 'getByKeycloakId')
  async getByKeycloakId(request: GetByKeycloakIdRequest): Promise<GrpcResponse<AuthUserGrpc>> {
    const user = await this.userService.getAuthUser(request.keycloakUserId);
    return user ? GrpcResponse.success(user) : GrpcResponse.failure(ERROR_CODE.USER_NOT_FOUND);
  }
}
