import { sign } from 'jsonwebtoken';
import { bearerTokenOf, ChatbotTokenRules, verifyChatbotCustomerToken } from './chatbot-customer-token.util';

const SECRET = 'khoa-thu-dung-chung-it-nhat-32-ky-tu';
const rules: ChatbotTokenRules = { secret: SECRET, issuer: 'luxberry-bff', audience: 'luxberry-chatbot' };
const NOW = 1_800_000_000;

/** Token đúng như authorizer ký (signChatbotToken): sub, iat, exp, iss, aud; token khách không có role. */
const tokenOf = (claims: Record<string, unknown> = {}, secret = SECRET, algorithm: 'HS256' | 'HS512' = 'HS256') =>
  sign({ sub: 'KH0412', iat: NOW, exp: NOW + 600, iss: 'luxberry-bff', aud: 'luxberry-chatbot', ...claims }, secret, {
    algorithm,
  });

describe('bearerTokenOf', () => {
  it('lấy token sau "Bearer", không phân biệt hoa thường', () => {
    expect(bearerTokenOf('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerTokenOf('bearer abc')).toBe('abc');
    expect(bearerTokenOf(['Bearer abc'])).toBe('abc');
  });

  it('không có header hoặc sai dạng: null', () => {
    expect(bearerTokenOf(undefined)).toBeNull();
    expect(bearerTokenOf('Basic abc')).toBeNull();
    expect(bearerTokenOf('Bearer')).toBeNull();
  });
});

describe('verifyChatbotCustomerToken', () => {
  it('nhận token khách hợp lệ, trả mã khách từ sub', () => {
    expect(verifyChatbotCustomerToken(tokenOf(), rules, NOW + 10)).toEqual({ ok: true, customerCode: 'KH0412' });
  });

  it('thiếu token: missing; chưa cấu hình khoá: not_configured (từ chối mọi token)', () => {
    expect(verifyChatbotCustomerToken(null, rules, NOW)).toEqual({ ok: false, reason: 'missing' });
    expect(verifyChatbotCustomerToken(tokenOf(), { ...rules, secret: '' }, NOW)).toEqual({
      ok: false,
      reason: 'not_configured',
    });
  });

  it('sai chữ ký, hết hạn, sai iss, sai aud: invalid', () => {
    expect(verifyChatbotCustomerToken(tokenOf({}, 'khoa-khac-hoan-toan-cung-du-32-ky-tu'), rules, NOW)).toMatchObject({
      reason: 'invalid',
    });
    expect(verifyChatbotCustomerToken(tokenOf(), rules, NOW + 600 + 60)).toMatchObject({ reason: 'invalid' });
    expect(verifyChatbotCustomerToken(tokenOf({ iss: 'ai-do' }), rules, NOW)).toMatchObject({ reason: 'invalid' });
    expect(verifyChatbotCustomerToken(tokenOf({ aud: 'ai-do' }), rules, NOW)).toMatchObject({ reason: 'invalid' });
  });

  it('không có exp: invalid (token không hết hạn không được nhận)', () => {
    const noExp = sign({ sub: 'KH0412', iss: 'luxberry-bff', aud: 'luxberry-chatbot' }, SECRET, { algorithm: 'HS256' });
    expect(verifyChatbotCustomerToken(noExp, rules, NOW)).toMatchObject({ reason: 'invalid' });
  });

  it('chỉ nhận HS256: thuật toán khác hoặc alg "none" là invalid', () => {
    expect(verifyChatbotCustomerToken(tokenOf({}, SECRET, 'HS512'), rules, NOW)).toMatchObject({ reason: 'invalid' });
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 'KH0412', exp: NOW + 600 })).toString('base64url');
    expect(verifyChatbotCustomerToken(`${header}.${payload}.`, rules, NOW)).toMatchObject({ reason: 'invalid' });
  });

  it('token khách vãng lai, nhân viên, dịch vụ: not_customer', () => {
    expect(verifyChatbotCustomerToken(tokenOf({ sub: 'guest:a1B2-c3' }), rules, NOW)).toMatchObject({
      reason: 'not_customer',
    });
    expect(verifyChatbotCustomerToken(tokenOf({ sub: 'staff:7', role: 'staff' }), rules, NOW)).toMatchObject({
      reason: 'not_customer',
    });
    expect(
      verifyChatbotCustomerToken(tokenOf({ sub: 'service:ai-bridge', role: 'service' }), rules, NOW),
    ).toMatchObject({ reason: 'not_customer' });
  });

  it('sub là mã khách nhưng có claim role (bất kỳ giá trị nào): not_customer', () => {
    expect(verifyChatbotCustomerToken(tokenOf({ role: 'customer' }), rules, NOW)).toMatchObject({
      reason: 'not_customer',
    });
  });

  it('thiếu sub hoặc sub lạ: not_customer', () => {
    expect(verifyChatbotCustomerToken(tokenOf({ sub: undefined }), rules, NOW)).toMatchObject({
      reason: 'not_customer',
    });
    expect(verifyChatbotCustomerToken(tokenOf({ sub: 'KH 0412' }), rules, NOW)).toMatchObject({
      reason: 'not_customer',
    });
    expect(verifyChatbotCustomerToken(tokenOf({ sub: 'guest' }), rules, NOW)).toMatchObject({ reason: 'not_customer' });
  });

  it('không cấu hình iss / aud thì không kiểm hai claim này (authorizer cũng không gắn)', () => {
    const bare = sign({ sub: 'KH0412', iat: NOW, exp: NOW + 600 }, SECRET, { algorithm: 'HS256' });
    expect(verifyChatbotCustomerToken(bare, { secret: SECRET, issuer: '', audience: '' }, NOW)).toEqual({
      ok: true,
      customerCode: 'KH0412',
    });
    // Đã cấu hình mà token không mang claim: từ chối.
    expect(verifyChatbotCustomerToken(bare, rules, NOW)).toMatchObject({ reason: 'invalid' });
  });
});
