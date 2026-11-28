import { Observable } from 'rxjs';
import { GrpcResponse } from '../common/response.interface';

// Kiểu TypeScript của proto/authorizer/authorizer.proto. Sửa proto thì sửa file này cho khớp.

export const AUTHORIZER_GRPC_SERVICE = 'AuthorizerService';

export interface VerifyUserTokenRequest {
  token: string;
  processId?: string;
}

/** Người dùng dạng đi qua gRPC: `customerCode` rỗng thay cho null. Guard đổi về AuthorizedUser bằng toAuthorizedUser(). */
export interface AuthorizedUserGrpc {
  id: string;
  keycloakUserId: string;
  customerCode: string;
  email: string;
  name: string;
  role: string;
  roles: string[];
  permissions: string[];
  isBlocked: boolean;
  emailVerified: boolean;
}

export enum VERIFY_TOKEN_REASON {
  INVALID_TOKEN = 'INVALID_TOKEN',
  USER_NOT_FOUND = 'USER_NOT_FOUND',
}

export interface VerifyUserTokenResult {
  valid: boolean;
  /** Lý do khi `valid = false`. */
  reason?: string;
  user?: AuthorizedUserGrpc | null;
  /** Thời điểm token hết hạn, giây kể từ epoch. */
  expiresAt?: number;
}

export interface AuthorizerGrpcService {
  verifyUserToken(request: VerifyUserTokenRequest): Observable<GrpcResponse<VerifyUserTokenResult>>;
}
