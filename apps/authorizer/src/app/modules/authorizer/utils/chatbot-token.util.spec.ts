import { verify } from 'jsonwebtoken';
import { chatbotServiceClaims, chatbotStaffClaims, chatbotSubject, signChatbotToken } from './chatbot-token.util';

const SECRET = 'khoa-bi-mat-dung-chung-it-nhat-32-ky-tu!!';

describe('chatbotSubject', () => {
  it('khách đã đăng nhập: sub là mã khách hàng', () => {
    expect(chatbotSubject({ customerCode: 'KH0169', guestId: 'abc' })).toBe('KH0169');
  });

  it('khách vãng lai: sub là guest:<mã phiên>', () => {
    expect(chatbotSubject({ customerCode: null, guestId: 'a1B2-c3_d4' })).toBe('guest:a1B2-c3_d4');
    expect(chatbotSubject({ guestId: 'x' })).toBe('guest:x');
  });

  it('không có cả mã khách lẫn mã phiên, hoặc mã sai dạng: null', () => {
    expect(chatbotSubject({})).toBeNull();
    expect(chatbotSubject({ customerCode: '', guestId: '' })).toBeNull();
    expect(chatbotSubject({ guestId: 'co khoang trang' })).toBeNull();
    expect(chatbotSubject({ guestId: 'x'.repeat(129) })).toBeNull();
    expect(chatbotSubject({ customerCode: 'guest:gia-mao' })).toBeNull();
    expect(chatbotSubject({ customerCode: 'KH01 69' })).toBeNull();
  });
});

describe('signChatbotToken', () => {
  const base = { secret: SECRET, issuer: '', audience: '', ttlSeconds: 600 };

  it('ký HS256 với sub và hạn dùng', () => {
    const { token, expiresIn } = signChatbotToken('KH0169', base, 1_700_000_000);
    const payload = verify(token, SECRET, { algorithms: ['HS256'], clockTimestamp: 1_700_000_100 }) as Record<
      string,
      unknown
    >;
    expect(expiresIn).toBe(600);
    expect(payload['sub']).toBe('KH0169');
    expect(payload['iat']).toBe(1_700_000_000);
    expect(payload['exp']).toBe(1_700_000_600);
  });

  it('không gắn iss, aud khi cấu hình để trống', () => {
    const { token } = signChatbotToken('guest:1', base, 1_700_000_000);
    const payload = verify(token, SECRET, { clockTimestamp: 1_700_000_100 }) as Record<string, unknown>;
    expect(payload).not.toHaveProperty('iss');
    expect(payload).not.toHaveProperty('aud');
  });

  it('gắn iss, aud khi cấu hình có giá trị', () => {
    const { token } = signChatbotToken(
      'KH0001',
      { ...base, issuer: 'cosmetics-bff', audience: 'chatbot' },
      1_700_000_000,
    );
    const payload = verify(token, SECRET, {
      issuer: 'cosmetics-bff',
      audience: 'chatbot',
      clockTimestamp: 1_700_000_100,
    }) as Record<string, unknown>;
    expect(payload['iss']).toBe('cosmetics-bff');
    expect(payload['aud']).toBe('chatbot');
  });
});

describe('chatbotServiceClaims', () => {
  it('ai-bridge: sub là service:ai-bridge, role là service', () => {
    expect(chatbotServiceClaims({ serviceName: 'ai-bridge' })).toEqual({ sub: 'service:ai-bridge', role: 'service' });
  });

  it('tên dịch vụ lạ, hoặc đi kèm mã khách, mã phiên: null', () => {
    expect(chatbotServiceClaims({ serviceName: 'bff' as never })).toBeNull();
    expect(chatbotServiceClaims({ serviceName: 'ai-bridge', customerCode: 'KH0001' })).toBeNull();
    expect(chatbotServiceClaims({ serviceName: 'ai-bridge', guestId: 'abc' })).toBeNull();
    expect(chatbotServiceClaims({ customerCode: 'KH0001' })).toBeNull();
  });

  it('đi kèm mã nhân viên: null', () => {
    expect(chatbotServiceClaims({ serviceName: 'ai-bridge', staffUserId: '12' })).toBeNull();
    expect(chatbotServiceClaims({ serviceName: 'ai-bridge', staffUserId: '' })).toBeNull();
  });
});

describe('chatbotStaffClaims', () => {
  it('nhân viên: sub là staff:<users.id>, role là staff', () => {
    expect(chatbotStaffClaims({ staffUserId: '12' })).toEqual({ sub: 'staff:12', role: 'staff' });
    expect(chatbotStaffClaims({ staffUserId: 'a1B2-c3_d4' })).toEqual({ sub: 'staff:a1B2-c3_d4', role: 'staff' });
  });

  it('mã nhân viên rỗng, sai dạng hoặc không phải chuỗi: null', () => {
    expect(chatbotStaffClaims({})).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: '' })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: 'staff:12' })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: 'co khoang trang' })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: 'x'.repeat(129) })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: 12 as never })).toBeNull();
  });

  it('đi kèm mã khách, mã phiên hoặc tên dịch vụ: null', () => {
    expect(chatbotStaffClaims({ staffUserId: '12', customerCode: 'KH0001' })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: '12', guestId: 'abc' })).toBeNull();
    expect(chatbotStaffClaims({ staffUserId: '12', serviceName: 'ai-bridge' })).toBeNull();
  });
});

describe('signChatbotToken với role', () => {
  const base = { secret: SECRET, issuer: 'cosmetics-bff', audience: 'chatbot', ttlSeconds: 300 };

  it('token dịch vụ mang role, cùng iss, aud', () => {
    const { token } = signChatbotToken('service:ai-bridge', base, 1_700_000_000, 'service');
    const payload = verify(token, SECRET, {
      issuer: 'cosmetics-bff',
      audience: 'chatbot',
      clockTimestamp: 1_700_000_100,
    }) as Record<string, unknown>;
    expect(payload['sub']).toBe('service:ai-bridge');
    expect(payload['role']).toBe('service');
    expect(payload['exp']).toBe(1_700_000_300);
  });

  it('token nhân viên mang role staff, cùng iss, aud', () => {
    const { token } = signChatbotToken('staff:12', { ...base, ttlSeconds: 600 }, 1_700_000_000, 'staff');
    const payload = verify(token, SECRET, {
      issuer: 'cosmetics-bff',
      audience: 'chatbot',
      clockTimestamp: 1_700_000_100,
    }) as Record<string, unknown>;
    expect(payload['sub']).toBe('staff:12');
    expect(payload['role']).toBe('staff');
    expect(payload['exp']).toBe(1_700_000_600);
  });

  it('token khách giữ nguyên dạng cũ: không có claim role', () => {
    const { token } = signChatbotToken('KH0001', base, 1_700_000_000);
    const payload = verify(token, SECRET, { clockTimestamp: 1_700_000_100 }) as Record<string, unknown>;
    expect(payload).not.toHaveProperty('role');
  });
});
