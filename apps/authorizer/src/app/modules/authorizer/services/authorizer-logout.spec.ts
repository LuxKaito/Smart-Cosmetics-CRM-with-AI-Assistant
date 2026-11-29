import { ConfigService } from '@nestjs/config';
import type { ClientGrpc } from '@nestjs/microservices';
import type { KeycloakHttpService } from '../../keycloak/services/keycloak-http.service';
import { AuthorizerService } from './authorizer.service';
import type { SessionRevocationService } from './session-revocation.service';
import type { TokenVerifierService, VerifiedToken } from './token-verifier.service';

// Các phụ thuộc này kéo theo gói ESM (cache-manager, jose) mà Jest không nạp được; ở đây chỉ cần bản giả.
jest.mock('../../keycloak/services/keycloak-http.service', () => ({ KeycloakHttpService: class {} }));
jest.mock('./session-revocation.service', () => ({ SessionRevocationService: class {} }));
jest.mock('./token-verifier.service', () => ({ TokenVerifierService: class {} }));

/** JWT có phần thân đọc được (chữ ký giả): đủ để `unverifiedClaims` đọc `sub` / `sid`. */
const jwt = (claims: Record<string, unknown>) =>
  ['eyJhbGciOiJIUzUxMiJ9', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'chu-ky'].join('.');

const verified = (overrides: Partial<VerifiedToken> = {}): VerifiedToken => ({
  sub: 'kc-victim',
  sid: 'sid-access',
  exp: 1,
  iat: 0,
  emailVerified: true,
  ...overrides,
});

const setup = () => {
  const keycloak = { logout: jest.fn(async (): Promise<boolean> => true) };
  const tokenVerifier = { verify: jest.fn(async (): Promise<VerifiedToken | null> => null) };
  const revocation = {
    revokeSession: jest.fn(async () => undefined),
    bumpGeneration: jest.fn(async () => undefined),
  };
  const service = new AuthorizerService(
    keycloak as unknown as KeycloakHttpService,
    tokenVerifier as unknown as TokenVerifierService,
    revocation as unknown as SessionRevocationService,
    {} as ClientGrpc,
    { getOrThrow: () => ({}) } as unknown as ConfigService,
  );
  return { service, keycloak, tokenVerifier, revocation };
};

describe('AuthorizerService.logout: chỉ thu hồi khi token là thật', () => {
  it('access token giả (chữ ký sai) mang sub / sid của người khác: không thu hồi gì, vẫn trả loggedOut', async () => {
    const { service, revocation, tokenVerifier } = setup();
    const forged = jwt({ sub: 'kc-victim', sid: 'sid-victim' });

    await expect(service.logout({ accessToken: forged })).resolves.toEqual({ loggedOut: true });

    expect(tokenVerifier.verify).toHaveBeenCalledWith(forged, { allowExpired: true });
    expect(revocation.revokeSession).not.toHaveBeenCalled();
    expect(revocation.bumpGeneration).not.toHaveBeenCalled();
  });

  it('access token đúng chữ ký (kể cả đã hết hạn): thu hồi phiên và tăng thế hệ của chính người đó', async () => {
    const { service, revocation, tokenVerifier } = setup();
    tokenVerifier.verify.mockResolvedValueOnce(verified({ sub: 'kc-me', sid: 'sid-me' }));

    await service.logout({ accessToken: 'access' });

    expect(revocation.revokeSession).toHaveBeenCalledWith('sid-me');
    expect(revocation.bumpGeneration).toHaveBeenCalledWith('kc-me');
  });

  it('chỉ có refresh token và Keycloak nhận nó (Keycloak đã kiểm chữ ký): thu hồi theo sid / sub của refresh token', async () => {
    const { service, revocation, keycloak } = setup();
    const refresh = jwt({ sub: 'kc-me', sid: 'sid-refresh' });

    await service.logout({ refreshToken: refresh });

    expect(keycloak.logout).toHaveBeenCalledWith(refresh);
    expect(revocation.revokeSession).toHaveBeenCalledWith('sid-refresh');
    expect(revocation.bumpGeneration).toHaveBeenCalledWith('kc-me');
  });

  it('refresh token bị Keycloak từ chối (giả, hết hạn, đã đăng xuất): không thu hồi gì', async () => {
    const { service, revocation, keycloak } = setup();
    keycloak.logout.mockResolvedValueOnce(false);

    await expect(service.logout({ refreshToken: jwt({ sub: 'kc-victim', sid: 'sid-victim' }) })).resolves.toEqual({
      loggedOut: true,
    });

    expect(revocation.revokeSession).not.toHaveBeenCalled();
    expect(revocation.bumpGeneration).not.toHaveBeenCalled();
  });

  it('không lấy được JWKS (Keycloak không trả lời): không thu hồi theo access token, không ném lỗi', async () => {
    const { service, revocation, tokenVerifier, keycloak } = setup();
    tokenVerifier.verify.mockRejectedValueOnce(new Error('JWKS timeout'));
    keycloak.logout.mockResolvedValueOnce(false);

    await expect(
      service.logout({ accessToken: 'access', refreshToken: jwt({ sub: 'kc-me', sid: 'sid-refresh' }) }),
    ).resolves.toEqual({ loggedOut: true });
    expect(revocation.revokeSession).not.toHaveBeenCalled();
  });
});
