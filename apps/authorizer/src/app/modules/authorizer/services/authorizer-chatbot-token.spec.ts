import { ConfigService } from '@nestjs/config';
import type { ClientGrpc } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { verify } from 'jsonwebtoken';
import { CreateChatbotTokenTcpRequest } from '@common/interfaces/tcp/contracts/authorizer.contract';
import type { KeycloakHttpService } from '../../keycloak/services/keycloak-http.service';
import { AuthorizerService } from './authorizer.service';
import type { SessionRevocationService } from './session-revocation.service';
import type { TokenVerifierService } from './token-verifier.service';

// Các phụ thuộc này kéo theo gói ESM (cache-manager, jose) mà Jest không nạp được; nhánh ký token không dùng tới chúng.
jest.mock('../../keycloak/services/keycloak-http.service', () => ({ KeycloakHttpService: class {} }));
jest.mock('./session-revocation.service', () => ({ SessionRevocationService: class {} }));
jest.mock('./token-verifier.service', () => ({ TokenVerifierService: class {} }));

const SECRET = 'khoa-bi-mat-dung-chung-it-nhat-32-ky-tu!!';
const TTL = 900;

/** Chỉ thử nhánh ký token chatbot: các phụ thuộc Keycloak, gRPC không được dùng tới nên để trống. */
const createService = (secret = SECRET) => {
  const config = {
    getOrThrow: (key: string) =>
      key === 'AUTH_CONFIG'
        ? {
            CHATBOT_JWT_SECRET: secret,
            CHATBOT_JWT_ISSUER: 'cosmetics-bff',
            CHATBOT_JWT_AUDIENCE: 'chatbot',
            CHATBOT_TOKEN_TTL: TTL,
          }
        : {},
  } as unknown as ConfigService;
  return new AuthorizerService(
    {} as KeycloakHttpService,
    {} as TokenVerifierService,
    {} as SessionRevocationService,
    {} as ClientGrpc,
    config,
  );
};

const claimsOf = (token: string) =>
  verify(token, SECRET, { issuer: 'cosmetics-bff', audience: 'chatbot' }) as Record<string, unknown>;

const errorOf = (run: () => unknown): { code?: string; statusCode?: number } => {
  try {
    run();
  } catch (error) {
    return (error as RpcException).getError() as { code?: string; statusCode?: number };
  }
  throw new Error('Yêu cầu lẽ ra phải bị từ chối');
};

describe('AuthorizerService.createChatbotToken', () => {
  const service = createService();

  it('token nhân viên: sub staff:<id>, role staff, hạn như token khách', () => {
    const { token, expiresIn } = service.createChatbotToken({ staffUserId: '7' });
    const claims = claimsOf(token);
    expect(expiresIn).toBe(TTL);
    expect(claims['sub']).toBe('staff:7');
    expect(claims['role']).toBe('staff');
    expect(Number(claims['exp']) - Number(claims['iat'])).toBe(TTL);
  });

  it('token khách và token dịch vụ không đổi', () => {
    const customer = claimsOf(service.createChatbotToken({ customerCode: 'KH0412' }).token);
    expect(customer['sub']).toBe('KH0412');
    expect(customer).not.toHaveProperty('role');

    const serviceToken = service.createChatbotToken({ serviceName: 'ai-bridge' });
    expect(claimsOf(serviceToken.token)['role']).toBe('service');
    expect(serviceToken.expiresIn).toBe(300);
  });

  it.each<[string, CreateChatbotTokenTcpRequest]>([
    ['nhân viên kèm mã khách', { staffUserId: '7', customerCode: 'KH0412' }],
    ['nhân viên kèm mã phiên', { staffUserId: '7', guestId: 'abc' }],
    ['nhân viên kèm tên dịch vụ', { staffUserId: '7', serviceName: 'ai-bridge' }],
    ['mã nhân viên rỗng', { staffUserId: '' }],
    ['mã nhân viên giả dạng sub', { staffUserId: 'staff:7' }],
    ['mã nhân viên rỗng kèm mã khách', { staffUserId: '', customerCode: 'KH0412' }],
  ])('từ chối yêu cầu lẫn lộn hoặc sai dạng: %s', (_label, request) => {
    expect(errorOf(() => service.createChatbotToken(request))).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  });

  it('thiếu khoá ký: 503', () => {
    expect(errorOf(() => createService('').createChatbotToken({ staffUserId: '7' }))).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      statusCode: 503,
    });
  });
});
