import { AuthorizedUser } from '../../common/authorized-user.interface';

// Hợp đồng TCP giữa BFF, user-access và authorizer. Các kiểu dùng cho nhóm khác nằm ở tcp/contracts/authorizer.contract.ts.

/** Cặp token Keycloak phát; thời hạn tính bằng giây, BFF dùng làm maxAge của cookie. */
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
}

/** authorizer.login */
export interface LoginTcpRequest {
  email: string;
  password: string;
}

export interface LoginTcpResponse extends TokenPair {
  user: AuthorizedUser;
}

/** authorizer.refresh */
export interface RefreshTcpRequest {
  refreshToken: string;
}

export type RefreshTcpResponse = LoginTcpResponse;

/** authorizer.logout: thiếu cả hai token thì không làm gì. */
export interface LogoutTcpRequest {
  refreshToken?: string | null;
  accessToken?: string | null;
}

export interface LogoutTcpResponse {
  loggedOut: boolean;
}

/** authorizer.change_password */
export interface ChangePasswordTcpRequest {
  keycloakUserId: string;
  email: string;
  currentPassword: string;
  newPassword: string;
}

export interface ChangePasswordTcpResponse {
  passwordChanged: boolean;
  refreshTokenRevoked: boolean;
  /** Phiên mới cho thiết bị vừa đổi mật khẩu; null nếu không cấp được (người dùng phải đăng nhập lại). */
  tokens: TokenPair | null;
}

/** authorizer.google.auth_url */
export interface GoogleAuthUrlTcpRequest {
  /** Địa chỉ callback của BFF mà Keycloak chuyển hướng về; phải nằm trong redirectUris của client. */
  redirectUri: string;
  /** Giá trị chống giả mạo yêu cầu, BFF giữ một bản trong cookie để so lại ở callback. */
  state: string;
}

export interface GoogleAuthUrlTcpResponse {
  url: string;
}

/** authorizer.google.exchange_code */
export interface GoogleExchangeCodeTcpRequest {
  code: string;
  redirectUri: string;
}

/** Thông tin danh tính lấy từ token sau khi Keycloak xác nhận, dùng để tạo hồ sơ lần đầu. */
export interface IdentityProfile {
  keycloakUserId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  emailVerified: boolean;
}

export interface GoogleExchangeCodeTcpResponse extends TokenPair {
  identity: IdentityProfile;
}

/** authorizer.invalidate_user */
export interface InvalidateUserTcpRequest {
  keycloakUserId: string;
  /** true: mọi access token đã phát trước thời điểm này bị từ chối (khoá tài khoản). */
  revokeTokens?: boolean;
}

/** keycloak.create_user */
export interface CreateKeycloakUserTcpRequest {
  email: string;
  name: string;
  password: string;
  emailVerified: boolean;
  enabled?: boolean;
}

export interface CreateKeycloakUserTcpResponse {
  keycloakUserId: string;
}

/** keycloak.delete_user */
export interface DeleteKeycloakUserTcpRequest {
  keycloakUserId: string;
}

/** keycloak.update_user: chỉ trường nào có mặt mới được cập nhật. */
export interface UpdateKeycloakUserTcpRequest {
  keycloakUserId: string;
  name?: string;
  emailVerified?: boolean;
}

/** keycloak.reset_password: gọi lặp lại được (đặt lại cùng mật khẩu, đăng xuất phiên đã đăng xuất vẫn là xong). */
export interface ResetKeycloakPasswordTcpRequest {
  keycloakUserId: string;
  newPassword: string;
  /** true: đặt luôn cờ đã xác thực email ở Keycloak (khách vừa chứng minh có hộp thư). */
  markEmailVerified?: boolean;
}

/** keycloak.set_enabled */
export interface SetKeycloakUserEnabledTcpRequest {
  keycloakUserId: string;
  enabled: boolean;
}

export interface KeycloakOperationTcpResponse {
  done: boolean;
}
