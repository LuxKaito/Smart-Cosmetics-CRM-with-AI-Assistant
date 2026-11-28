import { ExecutionContext, HttpException } from '@nestjs/common';
import { sign } from 'jsonwebtoken';
import { CustomerSummaryTcpResponse } from '@common/interfaces/tcp/user';
import { BffBookingConfig } from '../client/bff-booking.config';
import { CustomerDirectoryService } from '../services/customer-directory.service';
import { CHATBOT_CUSTOMER_KEY, ChatbotCustomerGuard } from './chatbot-customer.guard';

const SECRET = 'khoa-thu-dung-chung-it-nhat-32-ky-tu';
const config: BffBookingConfig = {
  timeoutMs: 1000,
  chatbotJwtSecret: SECRET,
  chatbotJwtIssuer: 'luxberry-bff',
  chatbotJwtAudience: 'luxberry-chatbot',
};

const customer: CustomerSummaryTcpResponse = {
  id: '12',
  customerCode: 'KH0412',
  email: 'a@example.test',
  name: 'Nguyễn Thị A',
  phone: '0901234567',
  isBlocked: false,
  emailVerified: true,
};

const tokenOf = (claims: Record<string, unknown> = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    { sub: 'KH0412', iat: now, exp: now + 600, iss: 'luxberry-bff', aud: 'luxberry-chatbot', ...claims },
    SECRET,
    { algorithm: 'HS256' },
  );
};

const contextOf = (headers: Record<string, string>) => {
  const request: Record<string, unknown> = { headers, processId: 'p-1' };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  return { request, context };
};

/** Lỗi guard ném: HttpException có thân đúng khuôn `{ success: false, data: { code } }`. */
const rejection = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    return { status: http.getStatus(), code: (http.getResponse() as { data: { code: string } }).data.code };
  }
  throw new Error('guard đã cho qua');
};

describe('ChatbotCustomerGuard', () => {
  let findByCode: jest.Mock;
  let guard: ChatbotCustomerGuard;

  beforeEach(() => {
    findByCode = jest.fn().mockResolvedValue(customer);
    guard = new ChatbotCustomerGuard(config, { findByCode } as unknown as CustomerDirectoryService);
  });

  it('token khách hợp lệ: tra user-access theo mã trong token, gắn hồ sơ vào request', async () => {
    const { request, context } = contextOf({ authorization: `Bearer ${tokenOf()}` });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(findByCode).toHaveBeenCalledWith('KH0412', 'p-1');
    expect(request[CHATBOT_CUSTOMER_KEY]).toEqual(customer);
  });

  it('không tin header tự khai: X-Customer-Code bị bỏ qua, mã khách chỉ lấy từ token', async () => {
    const { request, context } = contextOf({ authorization: `Bearer ${tokenOf()}`, 'x-customer-code': 'KH0001' });

    await guard.canActivate(context);
    expect(findByCode).toHaveBeenCalledWith('KH0412', 'p-1');
    expect((request[CHATBOT_CUSTOMER_KEY] as CustomerSummaryTcpResponse).customerCode).toBe('KH0412');
  });

  it('thiếu token: 401 AUTH_REQUIRED, không gọi user-access', async () => {
    const { context } = contextOf({ 'x-customer-code': 'KH0412' });

    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 401, code: 'AUTH_REQUIRED' });
    expect(findByCode).not.toHaveBeenCalled();
  });

  it.each([
    ['khách vãng lai', { sub: 'guest:a1B2-c3' }],
    ['nhân viên', { sub: 'staff:7', role: 'staff' }],
    ['dịch vụ', { sub: 'service:ai-bridge', role: 'service' }],
    ['sai issuer', { iss: 'ai-do' }],
  ])('token %s: 401 INVALID_TOKEN', async (_label, claims) => {
    const { context } = contextOf({ authorization: `Bearer ${tokenOf(claims)}` });

    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 401, code: 'INVALID_TOKEN' });
    expect(findByCode).not.toHaveBeenCalled();
  });

  it('token ký bằng khoá khác: 401 INVALID_TOKEN', async () => {
    const forged = sign(
      { sub: 'KH0412', exp: Math.floor(Date.now() / 1000) + 600 },
      'khoa-gia-mao-cung-du-32-ky-tu-nhe',
    );
    const { context } = contextOf({ authorization: `Bearer ${forged}` });

    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 401, code: 'INVALID_TOKEN' });
  });

  it('chưa cấu hình CHATBOT_JWT_SECRET: từ chối mọi token (401)', async () => {
    const open = new ChatbotCustomerGuard({ ...config, chatbotJwtSecret: '' }, {
      findByCode,
    } as unknown as CustomerDirectoryService);
    const { context } = contextOf({ authorization: `Bearer ${tokenOf()}` });

    await expect(rejection(open.canActivate(context))).resolves.toEqual({ status: 401, code: 'INVALID_TOKEN' });
  });

  it('mã khách không còn ở user-access: 401; tài khoản bị khoá: 403 USER_BLOCKED', async () => {
    const { context } = contextOf({ authorization: `Bearer ${tokenOf()}` });

    findByCode.mockResolvedValueOnce(null);
    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 401, code: 'INVALID_TOKEN' });

    findByCode.mockResolvedValueOnce({ ...customer, isBlocked: true });
    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 403, code: 'USER_BLOCKED' });
  });

  it('user-access không trả lời: 503 SERVICE_UNAVAILABLE', async () => {
    findByCode.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const { context } = contextOf({ authorization: `Bearer ${tokenOf()}` });

    await expect(rejection(guard.canActivate(context))).resolves.toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
  });
});
