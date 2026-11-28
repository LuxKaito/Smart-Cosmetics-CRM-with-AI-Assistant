import { identityKey, tokenRequestOf } from './chatbot-token.provider';

describe('identityKey / tokenRequestOf', () => {
  it('khách đã đăng nhập: khoá là mã KH, yêu cầu chỉ mang customerCode', () => {
    expect(identityKey({ customerCode: 'KH0412' })).toBe('KH0412');
    expect(tokenRequestOf({ customerCode: 'KH0412' })).toEqual({ customerCode: 'KH0412' });
  });

  it('khách vãng lai: khoá guest:<mã phiên>, yêu cầu chỉ mang guestId', () => {
    expect(identityKey({ guestId: 'abc' })).toBe('guest:abc');
    expect(tokenRequestOf({ guestId: 'abc' })).toEqual({ guestId: 'abc' });
  });

  it('nhân viên: khoá staff:<users.id>, yêu cầu chỉ mang staffUserId', () => {
    expect(identityKey({ staffUserId: '7' })).toBe('staff:7');
    expect(tokenRequestOf({ staffUserId: '7' })).toEqual({ staffUserId: '7' });
  });

  it('ba loại danh tính không trùng khoá bộ đệm', () => {
    const keys = [identityKey({ customerCode: '7' }), identityKey({ guestId: '7' }), identityKey({ staffUserId: '7' })];
    expect(new Set(keys).size).toBe(3);
  });
});
