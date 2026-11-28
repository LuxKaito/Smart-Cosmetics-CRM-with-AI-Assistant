import { createHash } from 'crypto';
import {
  cacheTtlMs,
  isCacheEntryFresh,
  isObviouslyInvalid,
  notBeforeKey,
  revokedSessionKey,
  tokenCacheKey,
  unverifiedClaims,
  userGenerationKey,
} from './auth-cache.util';

const jwt = (payload: object) =>
  ['eyJhbGciOiJSUzI1NiJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'chu-ky'].join('.');

describe('auth-cache.util', () => {
  it('khoá đệm của token là băm SHA-256, không chứa token gốc', () => {
    const key = tokenCacheKey('token-bi-mat');
    expect(key).toBe('auth:token:' + createHash('sha256').update('token-bi-mat').digest('hex'));
    expect(key).not.toContain('token-bi-mat');
  });

  it('các khoá theo người dùng và phiên có tiền tố riêng', () => {
    expect(userGenerationKey('kc-1')).toBe('auth:gen:kc-1');
    expect(notBeforeKey('kc-1')).toBe('auth:not-before:kc-1');
    expect(revokedSessionKey('sid-1')).toBe('auth:revoked-session:sid-1');
  });

  describe('cacheTtlMs', () => {
    const now = 1_000_000_000_000;

    it('không vượt quá thời hạn tối đa', () => {
      expect(cacheTtlMs(now / 1000 + 900, 300_000, now)).toBe(300_000);
    });

    it('không vượt quá thời gian sống còn lại của token', () => {
      expect(cacheTtlMs(now / 1000 + 20, 300_000, now)).toBe(20_000);
    });

    it('token đã hết hạn hoặc thiếu hạn thì không lưu đệm', () => {
      expect(cacheTtlMs(now / 1000 - 5, 300_000, now)).toBe(0);
      expect(cacheTtlMs(0, 300_000, now)).toBe(0);
      expect(cacheTtlMs(undefined, 300_000, now)).toBe(0);
    });
  });

  describe('isCacheEntryFresh', () => {
    const user = { id: '1' } as never;

    it('mục đệm dùng được khi thế hệ lúc lưu trùng thế hệ hiện tại', () => {
      expect(isCacheEntryFresh({ user, generation: null }, undefined)).toBe(true);
      expect(isCacheEntryFresh({ user, generation: null }, null)).toBe(true);
      expect(isCacheEntryFresh({ user, generation: 'g1' }, 'g1')).toBe(true);
    });

    it('mục đệm bị bỏ khi người dùng đã bị đổi thế hệ (khoá, đổi vai trò, đăng xuất)', () => {
      expect(isCacheEntryFresh({ user, generation: null }, 'g1')).toBe(false);
      expect(isCacheEntryFresh({ user, generation: 'g1' }, 'g2')).toBe(false);
    });

    it('không có mục đệm hoặc mục đệm hỏng thì coi là trượt', () => {
      expect(isCacheEntryFresh(undefined, undefined)).toBe(false);
      expect(isCacheEntryFresh({} as never, undefined)).toBe(false);
    });
  });

  describe('unverifiedClaims', () => {
    it('đọc sub, sid, exp, iat từ phần thân của JWT', () => {
      expect(unverifiedClaims(jwt({ sub: 'kc-1', sid: 's-1', exp: 20, iat: 10 }))).toEqual({
        sub: 'kc-1',
        sid: 's-1',
        exp: 20,
        iat: 10,
      });
    });

    it('chuỗi không phải JWT thì trả rỗng chứ không ném lỗi', () => {
      expect(unverifiedClaims('rac')).toEqual({});
      expect(unverifiedClaims('a.b.c')).toEqual({});
      expect(unverifiedClaims('')).toEqual({});
    });

    it('bỏ qua claim sai kiểu', () => {
      expect(unverifiedClaims(jwt({ sub: 5, exp: 'x' }))).toEqual({});
    });
  });

  describe('isObviouslyInvalid', () => {
    const now = 1_000_000_000_000;

    it('chuỗi không phải JWT hoặc thiếu sub, exp: chắc chắn không dùng được', () => {
      expect(isObviouslyInvalid('aaa.bbb.ccc', now)).toBe(true);
      expect(isObviouslyInvalid('', now)).toBe(true);
      expect(isObviouslyInvalid(jwt({ exp: now / 1000 + 60 }), now)).toBe(true);
      expect(isObviouslyInvalid(jwt({ sub: 'kc-1' }), now)).toBe(true);
    });

    it('token đã quá hạn: chắc chắn không dùng được', () => {
      expect(isObviouslyInvalid(jwt({ sub: 'kc-1', exp: now / 1000 - 1 }), now)).toBe(true);
      expect(isObviouslyInvalid(jwt({ sub: 'kc-1', exp: now / 1000 }), now)).toBe(true);
    });

    it('token còn hạn và đủ claim: phải để authorizer kiểm chữ ký', () => {
      expect(isObviouslyInvalid(jwt({ sub: 'kc-1', exp: now / 1000 + 60 }), now)).toBe(false);
    });
  });
});
