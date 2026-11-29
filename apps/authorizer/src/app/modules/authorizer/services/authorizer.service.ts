import { HttpStatus, Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ClientGrpc } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { GRPC_SERVICES } from '@common/configuration/grpc.config';
import { KeycloakConfiguration } from '@common/configuration/keycloak.config';
import { ERROR_CODE, ErrorCode } from '@common/constants/enum/error-code.enum';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { unverifiedClaims } from '@common/guards/utils/auth-cache.util';
import { toAuthorizedUser } from '@common/guards/utils/authorized-user.util';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { VERIFY_TOKEN_REASON, VerifyUserTokenResult } from '@common/interfaces/grpc/authorizer';
import { USER_ACCESS_GRPC_SERVICE, UserAccessGrpcService } from '@common/interfaces/grpc/user-access';
import {
  ChangePasswordTcpRequest,
  ChangePasswordTcpResponse,
  GoogleAuthUrlTcpRequest,
  GoogleAuthUrlTcpResponse,
  GoogleExchangeCodeTcpRequest,
  GoogleExchangeCodeTcpResponse,
  InvalidateUserTcpRequest,
  LoginTcpRequest,
  LoginTcpResponse,
  LogoutTcpRequest,
  LogoutTcpResponse,
  ResetKeycloakPasswordTcpRequest,
  TokenPair,
} from '@common/interfaces/tcp/authorizer';
import {
  CreateChatbotTokenTcpRequest,
  CreateChatbotTokenTcpResponse,
} from '@common/interfaces/tcp/contracts/authorizer.contract';
import { rpcError } from '@common/utils/rpc.util';
import { AuthConfiguration } from '../../../../configuration/auth.config';
import { KeycloakHttpService } from '../../keycloak/services/keycloak-http.service';
import {
  chatbotServiceClaims,
  chatbotStaffClaims,
  chatbotSubject,
  SERVICE_TOKEN_MAX_TTL_SECONDS,
  signChatbotToken,
} from '../utils/chatbot-token.util';
import { SessionRevocationService } from './session-revocation.service';
import { TokenVerifierService } from './token-verifier.service';

/** user-access không trả lời trong chừng này mili giây thì coi là không sẵn sàng. */
const USER_ACCESS_TIMEOUT_MS = 5000;

@Injectable()
export class AuthorizerService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(AuthorizerService.name);
  private readonly keycloakConfig: KeycloakConfiguration;
  private readonly authConfig: AuthConfiguration;
  private userAccess: UserAccessGrpcService;

  constructor(
    private readonly keycloak: KeycloakHttpService,
    private readonly tokenVerifier: TokenVerifierService,
    private readonly revocation: SessionRevocationService,
    @Inject(GRPC_SERVICES.USER_ACCESS_SERVICE) private readonly userAccessClient: ClientGrpc,
    configService: ConfigService,
  ) {
    this.keycloakConfig = configService.getOrThrow<KeycloakConfiguration>('KEYCLOAK_CONFIG');
    this.authConfig = configService.getOrThrow<AuthConfiguration>('AUTH_CONFIG');
  }

  onModuleInit() {
    this.userAccess = this.userAccessClient.getService<UserAccessGrpcService>(USER_ACCESS_GRPC_SERVICE);
  }

  /** Bật nhà cung cấp danh tính Google trong realm nếu có khoá; thiếu khoá thì không tạo gì. Lỗi không chặn khởi động. */
  async onApplicationBootstrap() {
    if (!this.googleConfigured) {
      this.logger.log('Chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET: đăng nhập Google không được bật.');
      return;
    }
    try {
      await this.keycloak.ensureGoogleIdentityProvider();
      this.logger.log('Đã bật nhà cung cấp danh tính Google trong Keycloak.');
    } catch (error) {
      this.logger.error(
        'Không bật được nhà cung cấp danh tính Google: ' +
          JSON.stringify((error as { getError?: () => unknown }).getError?.() ?? String(error)),
      );
    }
  }

  private get googleConfigured(): boolean {
    return !!this.keycloakConfig.GOOGLE_CLIENT_ID && !!this.keycloakConfig.GOOGLE_CLIENT_SECRET;
  }

  // ---------- người dùng ----------

  /** Hồ sơ, vai trò, quyền của người dùng theo id Keycloak; null khi user-access không có hồ sơ đó. */
  private async findUser(keycloakUserId: string | undefined, processId?: string): Promise<AuthorizedUser | null> {
    if (!keycloakUserId) return null;
    try {
      const response = await firstValueFrom(
        this.userAccess.getByKeycloakId({ keycloakUserId, processId }).pipe(timeout(USER_ACCESS_TIMEOUT_MS)),
      );
      if (response?.code !== HTTP_MESSAGE.OK || !response.data?.id) return null;
      return toAuthorizedUser(response.data);
    } catch (error) {
      this.logger.error('Không gọi được user-access qua gRPC: ' + (error as Error).message);
      throw rpcError(ERROR_CODE.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  /**
   * Sau khi Keycloak cấp token: lấy hồ sơ và từ chối nếu tài khoản không được phép đăng nhập. Khi từ chối thì thu hồi
   * luôn phiên vừa tạo để không để lại refresh token dùng được.
   */
  private async completeLogin(
    tokens: TokenPair,
    missingUser: ErrorCode,
    processId?: string,
  ): Promise<LoginTcpResponse> {
    const reject = async (code: ErrorCode, status: HttpStatus) => {
      await this.keycloak.logout(tokens.refreshToken);
      return rpcError(code, status);
    };

    // Token vừa nhận trực tiếp từ Keycloak nên đọc claim mà không cần kiểm chữ ký lại.
    let user: AuthorizedUser | null;
    try {
      user = await this.findUser(unverifiedClaims(tokens.accessToken).sub, processId);
    } catch (error) {
      await this.keycloak.logout(tokens.refreshToken);
      throw error;
    }
    if (!user) throw await reject(missingUser, HttpStatus.UNAUTHORIZED);
    if (user.isBlocked) throw await reject(ERROR_CODE.USER_BLOCKED, HttpStatus.FORBIDDEN);
    if (!user.emailVerified) throw await reject(ERROR_CODE.EMAIL_NOT_VERIFIED, HttpStatus.FORBIDDEN);
    return { ...tokens, user };
  }

  // ---------- đăng nhập, làm mới, đăng xuất ----------

  async login(request: LoginTcpRequest, processId?: string): Promise<LoginTcpResponse> {
    const tokens = await this.keycloak.passwordGrant(request.email, request.password);
    return this.completeLogin(tokens, ERROR_CODE.INVALID_CREDENTIALS, processId);
  }

  async refresh(refreshToken: string, processId?: string): Promise<LoginTcpResponse> {
    if (!refreshToken) throw rpcError(ERROR_CODE.INVALID_TOKEN, HttpStatus.UNAUTHORIZED);
    const tokens = await this.keycloak.refreshGrant(refreshToken);
    return this.completeLogin(tokens, ERROR_CODE.INVALID_TOKEN, processId);
  }

  /**
   * Thu hồi phiên (sid) và tăng thế hệ (sub) CHỈ theo token đã được kiểm là thật; token giả chỉ dẫn tới việc BFF xoá cookie.
   * Không kiểm thì ai cũng gửi được một JWT tự viết mang sub / sid của người khác để đăng xuất họ.
   * - access token: kiểm chữ ký RS256 qua JWKS, cho phép đã hết hạn (người dùng phải đăng xuất được khi token vừa hết hạn);
   * - refresh token: Keycloak ký bằng khoá nội bộ của realm (không có trong JWKS) nên không kiểm tại đây được; Keycloak
   *   nhận nó ở endpoint logout (2xx) nghĩa là Keycloak đã kiểm và token là thật, khi đó mới tin sid / sub của nó.
   */
  async logout(request: LogoutTcpRequest): Promise<LogoutTcpResponse> {
    const refreshAccepted = request.refreshToken ? await this.keycloak.logout(request.refreshToken) : false;

    const sessions: Array<{ sub?: string; sid?: string }> = [];
    if (request.accessToken) {
      try {
        const verified = await this.tokenVerifier.verify(request.accessToken, { allowExpired: true });
        if (verified) sessions.push(verified);
      } catch (error) {
        this.logger.warn('Không kiểm được access token khi đăng xuất, chỉ xoá cookie: ' + (error as Error).message);
      }
    }
    if (refreshAccepted && request.refreshToken) sessions.push(unverifiedClaims(request.refreshToken));

    for (const sid of new Set(sessions.map((claims) => claims.sid).filter(Boolean) as string[])) {
      await this.revocation.revokeSession(sid);
    }
    for (const sub of new Set(sessions.map((claims) => claims.sub).filter(Boolean) as string[])) {
      await this.revocation.bumpGeneration(sub);
    }
    return { loggedOut: true };
  }

  /** Kiểm mật khẩu hiện tại bằng một lần đăng nhập thử, đặt mật khẩu mới, rồi đăng xuất mọi phiên đang có. */
  async changePassword(request: ChangePasswordTcpRequest): Promise<ChangePasswordTcpResponse> {
    if (request.currentPassword === request.newPassword)
      throw rpcError(ERROR_CODE.PASSWORD_UNCHANGED, HttpStatus.BAD_REQUEST);

    let trial: TokenPair;
    try {
      trial = await this.keycloak.passwordGrant(request.email, request.currentPassword);
    } catch (error) {
      const code = (error as { getError?: () => { code?: string } }).getError?.()?.code;
      if (code === ERROR_CODE.INVALID_CREDENTIALS)
        throw rpcError(ERROR_CODE.INVALID_CURRENT_PASSWORD, HttpStatus.UNAUTHORIZED);
      throw error;
    }
    // Không tin email do bên gọi gửi: mật khẩu vừa kiểm phải thuộc đúng tài khoản đang đổi.
    if (unverifiedClaims(trial.accessToken).sub !== request.keycloakUserId) {
      await this.keycloak.logout(trial.refreshToken);
      throw rpcError(ERROR_CODE.INVALID_CURRENT_PASSWORD, HttpStatus.UNAUTHORIZED);
    }

    await this.keycloak.resetPassword(request.keycloakUserId, request.newPassword);
    await this.signOutEverywhere(request.keycloakUserId);

    // Cấp phiên mới cho thiết bị vừa đổi mật khẩu để người dùng không bị văng ra; các thiết bị khác phải đăng nhập lại.
    const tokens = await this.keycloak.passwordGrant(request.email, request.newPassword).catch(() => null);
    return { passwordChanged: true, refreshTokenRevoked: true, tokens };
  }

  /**
   * Quên mật khẩu (user-access gọi sau khi đã kiểm mã trong thư): đặt mật khẩu mới rồi đăng xuất mọi phiên, giống đổi mật khẩu
   * nhưng không cần mật khẩu cũ và không cấp phiên mới. Gọi lặp lại được: đặt lại cùng mật khẩu, đăng xuất lần nữa vẫn là xong.
   * Tài khoản Google (tạo qua nhà cung cấp danh tính, chưa có mật khẩu) cũng là người dùng cục bộ của realm nên đặt được mật khẩu.
   */
  async resetPassword(request: ResetKeycloakPasswordTcpRequest): Promise<void> {
    await this.keycloak.resetPassword(request.keycloakUserId, request.newPassword);
    await this.signOutEverywhere(request.keycloakUserId);
    if (request.markEmailVerified) {
      // Cờ ở Keycloak chỉ để hai bên khớp nhau; đăng nhập dựa vào `users.email_verified` nên lỗi ở đây không làm hỏng việc đặt lại.
      await this.keycloak.updateUser(request.keycloakUserId, { emailVerified: true }).catch((error: unknown) => {
        const payload = (error as { getError?: () => unknown }).getError?.() ?? (error as Error)?.message;
        this.logger.warn(
          `Không đặt được cờ email đã xác thực ở Keycloak sau khi đặt lại mật khẩu: ${JSON.stringify(payload)}`,
        );
      });
    }
  }

  /**
   * Đăng xuất mọi phiên và làm mất hiệu lực ngay access token đang lưu hành. Thu hồi theo từng phiên (sid) chứ không chỉ
   * theo mốc `iat`: mốc tính bằng giây nên token của thiết bị khác phát trong cùng giây với lúc đổi mật khẩu sẽ lọt qua.
   * Mốc vẫn giữ làm lớp dự phòng cho token không mang `sid`.
   */
  private async signOutEverywhere(keycloakUserId: string): Promise<void> {
    const closedSessions = await this.keycloak.logoutAllSessions(keycloakUserId);
    await this.revocation.revokeSessions(closedSessions);
    await this.revocation.revokeTokensIssuedBefore(keycloakUserId);
    await this.revocation.bumpGeneration(keycloakUserId);
  }

  async invalidateUser(request: InvalidateUserTcpRequest): Promise<void> {
    if (request.revokeTokens) await this.revocation.revokeTokensIssuedBefore(request.keycloakUserId);
    await this.revocation.bumpGeneration(request.keycloakUserId);
  }

  // ---------- xác minh token (gRPC) ----------

  async verifyUserToken(token: string, processId?: string): Promise<VerifyUserTokenResult> {
    const invalid = (reason: VERIFY_TOKEN_REASON): VerifyUserTokenResult => ({ valid: false, reason });

    const verified = token ? await this.tokenVerifier.verify(token) : null;
    if (!verified) return invalid(VERIFY_TOKEN_REASON.INVALID_TOKEN);
    if (await this.revocation.isRevoked(verified)) return invalid(VERIFY_TOKEN_REASON.INVALID_TOKEN);

    const user = await this.findUser(verified.sub, processId);
    if (!user) return invalid(VERIFY_TOKEN_REASON.USER_NOT_FOUND);

    // proto3 không có null: mã khách hàng vắng mặt đi qua gRPC dưới dạng chuỗi rỗng.
    return { valid: true, user: { ...user, customerCode: user.customerCode ?? '' }, expiresAt: verified.exp };
  }

  // ---------- đăng nhập Google qua Keycloak ----------

  googleAuthUrl(request: GoogleAuthUrlTcpRequest): GoogleAuthUrlTcpResponse {
    if (!this.googleConfigured) throw rpcError(ERROR_CODE.GOOGLE_LOGIN_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    return { url: this.keycloak.authorizationUrl(request.redirectUri, request.state, 'google') };
  }

  async googleExchangeCode(request: GoogleExchangeCodeTcpRequest): Promise<GoogleExchangeCodeTcpResponse> {
    if (!this.googleConfigured) throw rpcError(ERROR_CODE.GOOGLE_LOGIN_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);

    const tokens = await this.keycloak.codeGrant(request.code, request.redirectUri);
    const verified = await this.tokenVerifier.verify(tokens.accessToken);
    if (!verified?.email) {
      await this.keycloak.logout(tokens.refreshToken);
      throw rpcError(ERROR_CODE.GOOGLE_LOGIN_FAILED, HttpStatus.BAD_REQUEST);
    }
    return {
      ...tokens,
      identity: {
        keycloakUserId: verified.sub,
        email: verified.email.toLowerCase(),
        name: verified.name || verified.email.split('@')[0],
        avatarUrl: verified.picture ?? null,
        emailVerified: verified.emailVerified,
      },
    };
  }

  // ---------- token cho chatbot ----------

  createChatbotToken(request: CreateChatbotTokenTcpRequest): CreateChatbotTokenTcpResponse {
    if (!this.authConfig.CHATBOT_JWT_SECRET) {
      this.logger.error('Thiếu CHATBOT_JWT_SECRET nên không ký được token chatbot.');
      throw rpcError(ERROR_CODE.SERVICE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
    const options = {
      secret: this.authConfig.CHATBOT_JWT_SECRET,
      issuer: this.authConfig.CHATBOT_JWT_ISSUER,
      audience: this.authConfig.CHATBOT_JWT_AUDIENCE,
      ttlSeconds: this.authConfig.CHATBOT_TOKEN_TTL,
    };

    // Token dịch vụ (ai-bridge gọi /internal/* của chatbot): cùng khoá, iss, aud; hạn không quá 5 phút.
    if (request?.serviceName !== undefined) {
      const service = chatbotServiceClaims(request);
      if (!service) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['serviceName không hợp lệ.']);
      const ttlSeconds = Math.min(options.ttlSeconds, SERVICE_TOKEN_MAX_TTL_SECONDS);
      return signChatbotToken(service.sub, { ...options, ttlSeconds }, undefined, service.role);
    }

    // Token nhân viên (trang lịch hẹn của nhân viên): cùng khoá, iss, aud và hạn như token khách, thêm role "staff".
    if (request?.staffUserId !== undefined) {
      const staff = chatbotStaffClaims(request);
      if (!staff) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['staffUserId không hợp lệ.']);
      return signChatbotToken(staff.sub, options, undefined, staff.role);
    }

    const subject = chatbotSubject(request ?? {});
    if (!subject)
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['Cần customerCode hoặc guestId hợp lệ.']);

    return signChatbotToken(subject, options);
  }
}
