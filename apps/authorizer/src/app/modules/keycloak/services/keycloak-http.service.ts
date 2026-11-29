import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError, AxiosInstance } from 'axios';
import { KeycloakConfiguration } from '@common/configuration/keycloak.config';
import { TokenPair } from '@common/interfaces/tcp/authorizer';
import { rpcError } from '@common/utils/rpc.util';
import {
  classifyAdminError,
  classifyTokenError,
  splitLocationId,
  TokenErrorBody,
  TokenGrant,
} from '../utils/keycloak-error.util';
import { sessionIdsOf } from '../utils/keycloak-session.util';

/** Phản hồi của endpoint token (OpenID Connect). */
interface KeycloakTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  refresh_expires_in: number;
}

/** Người dùng dạng Admin REST API của Keycloak (chỉ các trường dịch vụ dùng tới). */
export interface KeycloakUserInput {
  email: string;
  name: string;
  password: string;
  emailVerified: boolean;
  enabled: boolean;
}

const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' };
/** Xin lại token của service account trước khi hết hạn chừng này giây để không gửi đi token sắp chết. */
const CLIENT_TOKEN_SKEW_SECONDS = 30;

/**
 * Mọi lời gọi HTTP tới Keycloak: endpoint token (đăng nhập, làm mới, đăng xuất) và Admin REST API (quản lý người dùng).
 * Admin API được gọi bằng service account của client `cosmetics-bff` trong chính realm này (client credentials),
 * không dùng tài khoản quản trị của realm master (xem bản hướng dẫn, mục Keycloak).
 */
@Injectable()
export class KeycloakHttpService {
  private readonly logger = new Logger(KeycloakHttpService.name);
  private readonly http: AxiosInstance;
  private readonly config: KeycloakConfiguration;
  private clientToken: { value: string; expiresAt: number } | null = null;

  constructor(configService: ConfigService) {
    this.config = configService.getOrThrow<KeycloakConfiguration>('KEYCLOAK_CONFIG');
    this.http = axios.create({ baseURL: this.config.HOST, timeout: 10_000 });
  }

  private get tokenPath(): string {
    return `/realms/${this.config.REALM}/protocol/openid-connect/token`;
  }

  private get adminPath(): string {
    return `/admin/realms/${this.config.REALM}`;
  }

  private clientForm(fields: Record<string, string>): URLSearchParams {
    return new URLSearchParams({
      client_id: this.config.CLIENT_ID,
      client_secret: this.config.CLIENT_SECRET,
      ...fields,
    });
  }

  // ---------- endpoint token ----------

  private async requestTokens(fields: Record<string, string>, grant: TokenGrant): Promise<TokenPair> {
    try {
      const { data } = await this.http.post<KeycloakTokenResponse>(this.tokenPath, this.clientForm(fields), {
        headers: FORM_HEADERS,
      });
      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresIn: data.expires_in,
        refreshExpiresIn: data.refresh_expires_in,
      };
    } catch (error) {
      const response = (error as AxiosError<TokenErrorBody>).response;
      const { code, status } = classifyTokenError(response?.status, response?.data, grant);
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        // Chỉ ghi mã lỗi của Keycloak, không ghi thân yêu cầu (có mật khẩu và client secret).
        this.logger.error(
          `Keycloak từ chối cấp token (${grant}): HTTP ${response?.status ?? 'không phản hồi'} ${response?.data?.error ?? (error as Error).message}`,
        );
      }
      throw rpcError(code, status);
    }
  }

  /** Đăng nhập bằng email và mật khẩu (Direct Access Grant). Realm dùng email làm tên đăng nhập. */
  passwordGrant(email: string, password: string): Promise<TokenPair> {
    return this.requestTokens({ grant_type: 'password', scope: 'openid', username: email, password }, 'password');
  }

  refreshGrant(refreshToken: string): Promise<TokenPair> {
    return this.requestTokens({ grant_type: 'refresh_token', refresh_token: refreshToken }, 'refresh');
  }

  /** Đổi mã uỷ quyền lấy token sau khi Keycloak chuyển hướng về BFF (Authorization Code Flow). */
  codeGrant(code: string, redirectUri: string): Promise<TokenPair> {
    return this.requestTokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, 'code');
  }

  /**
   * Thu hồi phiên của một refresh token. Phiên đã hết hạn hay đã thu hồi cũng coi là xong (không ném lỗi).
   * @returns true khi Keycloak nhận token (2xx): Keycloak đã kiểm chữ ký và client của nó, nên token là thật;
   *   false khi Keycloak từ chối (400: token sai, hết hạn, đã đăng xuất) hoặc không trả lời
   */
  async logout(refreshToken: string): Promise<boolean> {
    try {
      await this.http.post(
        `/realms/${this.config.REALM}/protocol/openid-connect/logout`,
        this.clientForm({ refresh_token: refreshToken }),
        {
          headers: FORM_HEADERS,
        },
      );
      return true;
    } catch (error) {
      const status = (error as AxiosError).response?.status;
      if (status !== HttpStatus.BAD_REQUEST)
        this.logger.warn(`Không thu hồi được phiên ở Keycloak: HTTP ${status ?? 'không phản hồi'}`);
      return false;
    }
  }

  /** Địa chỉ trang đăng nhập của Keycloak, đi thẳng tới nhà cung cấp danh tính `idpHint`. Trình duyệt mở nên dùng PUBLIC_URL. */
  authorizationUrl(redirectUri: string, state: string, idpHint: string): string {
    const query = new URLSearchParams({
      client_id: this.config.CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      kc_idp_hint: idpHint,
    });
    return `${this.config.PUBLIC_URL}/realms/${this.config.REALM}/protocol/openid-connect/auth?${query.toString()}`;
  }

  // ---------- Admin REST API ----------

  private async adminHeaders(): Promise<Record<string, string>> {
    const now = Date.now();
    if (!this.clientToken || this.clientToken.expiresAt <= now) {
      const tokens = await this.requestTokens({ grant_type: 'client_credentials' }, 'password');
      this.clientToken = {
        value: tokens.accessToken,
        expiresAt: now + (tokens.expiresIn - CLIENT_TOKEN_SKEW_SECONDS) * 1000,
      };
    }
    return { Authorization: `Bearer ${this.clientToken.value}` };
  }

  /** Gọi Admin API; lỗi được đổi sang mã nghiệp vụ. `tolerate` là các HTTP status coi như thành công (để gọi lặp lại được). */
  private async admin<T>(
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: unknown,
    tolerate: number[] = [],
  ) {
    try {
      return await this.http.request<T>({
        method,
        url: this.adminPath + path,
        data: body,
        headers: await this.adminHeaders(),
      });
    } catch (error) {
      const status = (error as AxiosError).response?.status;
      if (status && tolerate.includes(status)) return null;
      // Token của service account bị Keycloak từ chối (ví dụ realm vừa được import lại): bỏ token đang giữ để lần sau xin mới.
      if (status === HttpStatus.UNAUTHORIZED) this.clientToken = null;
      const classified = classifyAdminError(status);
      if (classified.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `Keycloak Admin API lỗi: ${method.toUpperCase()} ${path.replace(/\/users\/[^/]+/, '/users/<id>')} → HTTP ${status ?? 'không phản hồi'}`,
        );
      }
      throw rpcError(classified.code, classified.status);
    }
  }

  /** Tạo người dùng, trả id của Keycloak. Email đã có thì lỗi EMAIL_EXISTS (409). */
  async createUser(input: KeycloakUserInput): Promise<string> {
    const response = await this.admin('post', '/users', {
      username: input.email,
      email: input.email,
      // Hệ thống chỉ có một trường họ tên, lưu trọn vào firstName; hồ sơ người dùng của realm không bắt buộc lastName.
      firstName: input.name,
      enabled: input.enabled,
      emailVerified: input.emailVerified,
      credentials: [{ type: 'password', value: input.password, temporary: false }],
    });
    const id = splitLocationId(response?.headers['location'] as string | undefined);
    if (!id) throw rpcError('IDENTITY_PROVIDER_ERROR', HttpStatus.SERVICE_UNAVAILABLE);
    return id;
  }

  /** Xoá người dùng; không còn thì vẫn coi là xong (lời gọi hoàn tác phải lặp lại được). */
  async deleteUser(keycloakUserId: string): Promise<void> {
    await this.admin('delete', `/users/${encodeURIComponent(keycloakUserId)}`, undefined, [HttpStatus.NOT_FOUND]);
  }

  /**
   * Cập nhật vài thuộc tính. Đọc bản hiện tại rồi ghi lại cả bản đã sửa: với hồ sơ người dùng khai báo của Keycloak 24+,
   * thuộc tính vắng mặt trong thân PUT có thể bị xoá, nên không gửi bản thiếu trường.
   */
  async updateUser(
    keycloakUserId: string,
    changes: { name?: string; emailVerified?: boolean; enabled?: boolean },
  ): Promise<void> {
    if (changes.name === undefined && changes.emailVerified === undefined && changes.enabled === undefined) return;
    const path = `/users/${encodeURIComponent(keycloakUserId)}`;
    const current = await this.admin<Record<string, unknown>>('get', path);
    const body: Record<string, unknown> = { ...(current?.data ?? {}) };
    if (changes.name !== undefined) body['firstName'] = changes.name;
    if (changes.emailVerified !== undefined) body['emailVerified'] = changes.emailVerified;
    if (changes.enabled !== undefined) body['enabled'] = changes.enabled;
    await this.admin('put', path, body);
  }

  async resetPassword(keycloakUserId: string, password: string): Promise<void> {
    await this.admin('put', `/users/${encodeURIComponent(keycloakUserId)}/reset-password`, {
      type: 'password',
      value: password,
      temporary: false,
    });
  }

  /**
   * Đăng xuất mọi phiên của người dùng (mọi refresh token mất hiệu lực) và trả id các phiên vừa bị đóng, để bên gọi
   * thu hồi luôn access token của những phiên đó (chữ ký JWT vẫn hợp lệ tới khi hết hạn).
   */
  async logoutAllSessions(keycloakUserId: string): Promise<string[]> {
    const path = `/users/${encodeURIComponent(keycloakUserId)}`;
    // Không liệt kê được phiên thì vẫn phải đăng xuất (mật khẩu có thể vừa đổi xong); mốc `iat` của bên gọi vẫn chặn token cũ.
    const sessions = await this.admin<unknown>('get', `${path}/sessions`, undefined, [HttpStatus.NOT_FOUND]).catch(
      () => null,
    );
    await this.admin('post', `${path}/logout`, undefined, [HttpStatus.NOT_FOUND]);
    return sessionIdsOf(sessions?.data);
  }

  /**
   * Bật nhà cung cấp danh tính Google trong realm theo khoá đang cấu hình (tạo mới hoặc cập nhật).
   * `trustEmail`: Google đã xác thực email nên Keycloak không yêu cầu xác thực lại.
   */
  async ensureGoogleIdentityProvider(): Promise<void> {
    const provider = {
      alias: 'google',
      providerId: 'google',
      enabled: true,
      trustEmail: true,
      config: {
        clientId: this.config.GOOGLE_CLIENT_ID,
        clientSecret: this.config.GOOGLE_CLIENT_SECRET,
        defaultScope: 'openid email profile',
        syncMode: 'IMPORT',
      },
    };
    const existing = await this.admin('get', '/identity-provider/instances/google', undefined, [HttpStatus.NOT_FOUND]);
    if (existing) await this.admin('put', '/identity-provider/instances/google', provider);
    else await this.admin('post', '/identity-provider/instances', provider);
  }
}
