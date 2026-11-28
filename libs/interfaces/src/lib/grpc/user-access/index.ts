import { Observable } from 'rxjs';
import { GrpcResponse } from '../common/response.interface';

// Kiểu TypeScript của proto/user-access/user-access.proto. Sửa proto thì sửa file này cho khớp.

export const USER_ACCESS_GRPC_SERVICE = 'UserAccessService';

export interface GetByKeycloakIdRequest {
  keycloakUserId: string;
  processId?: string;
}

/** Hồ sơ rút gọn dùng để xác thực. Qua gRPC, `customerCode` rỗng nghĩa là không có mã khách hàng. */
export interface AuthUserGrpc {
  id: string;
  keycloakUserId: string;
  customerCode: string;
  email: string;
  name: string;
  roles: string[];
  permissions: string[];
  isBlocked: boolean;
  emailVerified: boolean;
}

export interface UserAccessGrpcService {
  getByKeycloakId(request: GetByKeycloakIdRequest): Observable<GrpcResponse<AuthUserGrpc>>;
}
