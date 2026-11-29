import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ClientGrpc } from '@nestjs/microservices';
import { rpcError } from '@common/utils/rpc.util';
import type { KeycloakHttpService } from '../../keycloak/services/keycloak-http.service';
import { AuthorizerService } from './authorizer.service';
import type { SessionRevocationService } from './session-revocation.service';
import type { TokenVerifierService } from './token-verifier.service';

// Các phụ thuộc này kéo theo gói ESM (cache-manager, jose) mà Jest không nạp được; ở đây chỉ cần bản giả.
jest.mock('../../keycloak/services/keycloak-http.service', () => ({ KeycloakHttpService: class {} }));
jest.mock('./session-revocation.service', () => ({ SessionRevocationService: class {} }));
jest.mock('./token-verifier.service', () => ({ TokenVerifierService: class {} }));

const setup = () => {
  const calls: string[] = [];
  const keycloak = {
    resetPassword: jest.fn(async () => void calls.push('resetPassword')),
    logoutAllSessions: jest.fn(async () => {
      calls.push('logoutAllSessions');
      return ['sid-1', 'sid-2'];
    }),
    updateUser: jest.fn(async () => void calls.push('updateUser')),
  };
  const revocation = {
    revokeSessions: jest.fn(async () => void calls.push('revokeSessions')),
    revokeTokensIssuedBefore: jest.fn(async () => void calls.push('revokeTokensIssuedBefore')),
    bumpGeneration: jest.fn(async () => void calls.push('bumpGeneration')),
  };
  const config = { getOrThrow: () => ({}) } as unknown as ConfigService;
  const service = new AuthorizerService(
    keycloak as unknown as KeycloakHttpService,
    {} as TokenVerifierService,
    revocation as unknown as SessionRevocationService,
    {} as ClientGrpc,
    config,
  );
  return { service, keycloak, revocation, calls };
};

describe('AuthorizerService.resetPassword (quên mật khẩu)', () => {
  it('đặt mật khẩu (temporary: false do KeycloakHttpService gửi), đăng xuất mọi phiên, thu hồi access token, rồi đặt cờ email', async () => {
    const { service, keycloak, revocation, calls } = setup();
    await service.resetPassword({ keycloakUserId: 'kc-1', newPassword: 'MatKhauMoi1', markEmailVerified: true });

    expect(keycloak.resetPassword).toHaveBeenCalledWith('kc-1', 'MatKhauMoi1');
    expect(revocation.revokeSessions).toHaveBeenCalledWith(['sid-1', 'sid-2']);
    expect(revocation.revokeTokensIssuedBefore).toHaveBeenCalledWith('kc-1');
    expect(keycloak.updateUser).toHaveBeenCalledWith('kc-1', { emailVerified: true });
    expect(calls).toEqual([
      'resetPassword',
      'logoutAllSessions',
      'revokeSessions',
      'revokeTokensIssuedBefore',
      'bumpGeneration',
      'updateUser',
    ]);
  });

  it('Keycloak từ chối đặt mật khẩu thì ném lỗi (user-access giữ nguyên mã) và không đăng xuất', async () => {
    const { service, keycloak } = setup();
    keycloak.resetPassword.mockRejectedValueOnce(rpcError('IDENTITY_PROVIDER_ERROR', HttpStatus.SERVICE_UNAVAILABLE));
    await expect(service.resetPassword({ keycloakUserId: 'kc-1', newPassword: 'MatKhauMoi1' })).rejects.toBeDefined();
    expect(keycloak.logoutAllSessions).not.toHaveBeenCalled();
  });

  it('không đặt được cờ email ở Keycloak thì chỉ ghi log: mật khẩu đã đổi, phiên đã thu hồi', async () => {
    const { service, keycloak } = setup();
    keycloak.updateUser.mockRejectedValueOnce(new Error('400 user profile'));
    await expect(
      service.resetPassword({ keycloakUserId: 'kc-1', newPassword: 'MatKhauMoi1', markEmailVerified: true }),
    ).resolves.toBeUndefined();
  });

  it('không yêu cầu đặt cờ email thì không gọi updateUser', async () => {
    const { service, keycloak } = setup();
    await service.resetPassword({ keycloakUserId: 'kc-1', newPassword: 'MatKhauMoi1' });
    expect(keycloak.updateUser).not.toHaveBeenCalled();
  });
});
