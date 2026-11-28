import { createHmac } from 'node:crypto';
import { parseSepayTimestamp, signSepayPayload, verifySepayApiKey, verifySepaySignature } from './sepay-signature.util';

const KEY = 'khoa-thu-nghiem';
const body = Buffer.from('{"id":92704,"transferType":"in","transferAmount":255000,"content":"DH001430"}');
const now = Date.parse('2026-11-26T10:00:00.000Z');
const ts = String(Math.floor(now / 1000));

const check = (overrides: Partial<Parameters<typeof verifySepaySignature>[0]> = {}) =>
  verifySepaySignature({
    key: KEY,
    signature: signSepayPayload(KEY, ts, body),
    timestamp: ts,
    rawBody: body,
    toleranceSeconds: 300,
    nowMs: now,
    ...overrides,
  });

describe('chữ ký webhook SePay', () => {
  it('ký đúng chuỗi "{thời gian}.{thân gốc}" bằng HMAC-SHA256', () => {
    const expected = createHmac('sha256', KEY).update(`${ts}.${body.toString()}`).digest('hex');
    expect(signSepayPayload(KEY, ts, body)).toBe(expected);
  });

  it('chữ ký đúng: hợp lệ (hex, hex kèm "sha256=", base64)', () => {
    const hex = signSepayPayload(KEY, ts, body);
    expect(check()).toEqual({ ok: true });
    expect(check({ signature: `sha256=${hex}` })).toEqual({ ok: true });
    expect(check({ signature: Buffer.from(hex, 'hex').toString('base64') })).toEqual({ ok: true });
  });

  it('thân bản tin bị sửa một byte: sai chữ ký', () => {
    expect(check({ rawBody: Buffer.from(body.toString().replace('255000', '255001')) })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
  });

  it('sai khoá hoặc chữ ký rác: sai chữ ký', () => {
    expect(check({ signature: signSepayPayload('khoa-khac', ts, body) })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    });
    expect(check({ signature: 'abc' })).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
  });

  it('lệch giờ quá 5 phút: từ chối; trong 5 phút: nhận', () => {
    const old = String(Math.floor(now / 1000) - 301);
    expect(check({ timestamp: old, signature: signSepayPayload(KEY, old, body) })).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
    const recent = String(Math.floor(now / 1000) - 299);
    expect(check({ timestamp: recent, signature: signSepayPayload(KEY, recent, body) })).toEqual({ ok: true });
  });

  it('thiếu header, thiếu khoá: từ chối', () => {
    expect(check({ signature: undefined })).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
    expect(check({ timestamp: undefined })).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
    expect(check({ rawBody: undefined })).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
    expect(check({ key: '' })).toEqual({ ok: false, reason: 'NO_KEY' });
  });

  it('thời gian tính bằng giây hoặc mili giây', () => {
    expect(parseSepayTimestamp('1795727061')).toBe(1795727061000);
    expect(parseSepayTimestamp('1795727061182')).toBe(1795727061182);
    expect(parseSepayTimestamp('hôm nay')).toBeNull();
  });
});

// Kiểu chứng thực "API Key" của SePay (chọn ở bước Bảo mật khi tạo webhook): header `Authorization: Apikey <khoá>`.
describe('khoá API webhook SePay', () => {
  it('đúng khoá: nhận (không phân biệt hoa thường của chữ Apikey, bỏ khoảng trắng thừa)', () => {
    expect(verifySepayApiKey(KEY, 'Apikey ' + KEY)).toEqual({ ok: true });
    expect(verifySepayApiKey(KEY, '  apikey   ' + KEY + ' ')).toEqual({ ok: true });
  });
  it('sai khoá, sai kiểu, thiếu header: từ chối', () => {
    expect(verifySepayApiKey(KEY, 'Apikey khoa-khac')).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' });
    expect(verifySepayApiKey(KEY, 'Bearer ' + KEY)).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
    expect(verifySepayApiKey(KEY, undefined)).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
  });
  it('chưa cấu hình khoá: từ chối cả khi header rỗng khớp', () => {
    expect(verifySepayApiKey('', 'Apikey ')).toEqual({ ok: false, reason: 'NO_KEY' });
  });
});
