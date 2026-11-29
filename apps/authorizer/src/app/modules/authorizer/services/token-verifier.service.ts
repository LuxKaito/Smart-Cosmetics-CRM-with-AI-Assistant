import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decode, JwtPayload, verify } from 'jsonwebtoken';
import { JwksClient, SigningKeyNotFoundError } from 'jwks-rsa';
import { KeycloakConfiguration } from '@common/configuration/keycloak.config';

/** Các claim của access token Keycloak mà dịch vụ dùng tới. */
export interface VerifiedToken {
  /** Id người dùng ở Keycloak. */
  sub: string;
  /** Id phiên đăng nhập ở Keycloak. */
  sid?: string;
  exp: number;
  iat: number;
  email?: string;
  name?: string;
  picture?: string;
  emailVerified: boolean;
}

/**
 * Kiểm access token do Keycloak phát: chữ ký RS256 bằng khoá công khai lấy từ JWKS, issuer, hạn dùng, đúng client.
 * JWKS được gọi qua KEYCLOAK_HOST (địa chỉ nội bộ); issuer được so với KEYCLOAK_PUBLIC_URL vì token luôn mang địa chỉ
 * mà trình duyệt thấy.
 */
@Injectable()
export class TokenVerifierService {
  private readonly logger = new Logger(TokenVerifierService.name);
  private readonly config: KeycloakConfiguration;
  private readonly jwks: JwksClient;

  constructor(configService: ConfigService) {
    this.config = configService.getOrThrow<KeycloakConfiguration>('KEYCLOAK_CONFIG');
    this.jwks = new JwksClient({
      jwksUri: `${this.config.HOST}/realms/${this.config.REALM}/protocol/openid-connect/certs`,
      cache: true,
      cacheMaxAge: 10 * 60 * 1000,
      // Chặn việc gửi hàng loạt token mang `kid` lạ để ép dịch vụ gọi Keycloak liên tục.
      rateLimit: true,
      jwksRequestsPerMinute: 30,
      timeout: 5000,
    });
  }

  /**
   * @param options.allowExpired chỉ dùng khi đăng xuất: vẫn kiểm chữ ký, issuer, client nhưng chấp nhận token đã hết hạn
   * @returns các claim nếu token hợp lệ, null nếu token sai hay hết hạn
   * @throws khi không lấy được khoá công khai (Keycloak không trả lời): đó là lỗi hạ tầng, không phải token sai
   */
  async verify(token: string, options: { allowExpired?: boolean } = {}): Promise<VerifiedToken | null> {
    const decoded = decode(token, { complete: true });
    const kid = decoded?.header?.kid;
    if (!decoded || !kid || decoded.header.alg !== 'RS256') return null;

    let publicKey: string;
    try {
      publicKey = (await this.jwks.getSigningKey(kid)).getPublicKey();
    } catch (error) {
      if (error instanceof SigningKeyNotFoundError) return null;
      this.logger.error('Không lấy được JWKS của Keycloak: ' + (error as Error).message);
      throw error;
    }

    let payload: JwtPayload;
    try {
      payload = verify(token, publicKey, {
        algorithms: ['RS256'],
        issuer: this.config.ISSUER,
        ignoreExpiration: options.allowExpired === true,
      }) as JwtPayload;
    } catch {
      return null;
    }

    // `typ: Bearer` loại ID token; `azp` loại token của client khác trong cùng realm.
    if (payload['typ'] !== 'Bearer' || payload['azp'] !== this.config.CLIENT_ID) return null;
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null;

    return {
      sub: payload.sub,
      sid: typeof payload['sid'] === 'string' ? payload['sid'] : undefined,
      exp: payload.exp,
      iat: typeof payload.iat === 'number' ? payload.iat : 0,
      email: typeof payload['email'] === 'string' ? payload['email'] : undefined,
      name: typeof payload['name'] === 'string' ? payload['name'] : undefined,
      picture: typeof payload['picture'] === 'string' ? payload['picture'] : undefined,
      emailVerified: payload['email_verified'] === true,
    };
  }
}
