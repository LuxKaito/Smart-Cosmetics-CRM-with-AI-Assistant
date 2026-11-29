import { clientIp, hasInternalApiKey, INTERNAL_API_KEY_HEADER, parseTrustProxy, ProxyAwareRequest } from './proxy.util';

describe('parseTrustProxy (biến TRUST_PROXY → giá trị cho app.set("trust proxy"))', () => {
  it('bỏ trống, false, 0, off: không tin proxy nào (mặc định khi chạy máy cá nhân)', () => {
    for (const value of [undefined, '', '  ', 'false', 'FALSE', '0', 'off', 'no']) {
      expect(parseTrustProxy(value)).toBe(false);
    }
  });

  it('số: số bước proxy, trả kiểu number (chuỗi "1" bị Express đọc như danh sách địa chỉ)', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 2 ')).toBe(2);
  });

  it('true: tin mọi proxy', () => {
    expect(parseTrustProxy('true')).toBe(true);
  });

  it('danh sách tên mạng / địa chỉ, cách nhau dấu phẩy', () => {
    expect(parseTrustProxy('loopback, uniquelocal')).toEqual(['loopback', 'uniquelocal']);
    expect(parseTrustProxy('loopback,10.0.0.0/8,')).toEqual(['loopback', '10.0.0.0/8']);
  });
});

describe('hasInternalApiKey (Next server gọi BFF bằng khoá nội bộ)', () => {
  const headers = (value?: string | string[]) => ({ [INTERNAL_API_KEY_HEADER]: value });

  it('đúng khoá thì nhận', () => {
    expect(hasInternalApiKey(headers('khoa-noi-bo-dai'), 'khoa-noi-bo-dai')).toBe(true);
  });

  it('sai khoá, khác độ dài, thiếu header: không nhận', () => {
    expect(hasInternalApiKey(headers('khoa-sai'), 'khoa-noi-bo-dai')).toBe(false);
    expect(hasInternalApiKey(headers('k'), 'khoa-noi-bo-dai')).toBe(false);
    expect(hasInternalApiKey(headers(undefined), 'khoa-noi-bo-dai')).toBe(false);
    expect(hasInternalApiKey(headers(['khoa-noi-bo-dai', 'x']), 'khoa-noi-bo-dai')).toBe(false);
  });

  it('BFF chưa đặt khoá thì KHÔNG BAO GIỜ nhận, kể cả header rỗng', () => {
    expect(hasInternalApiKey(headers(''), '')).toBe(false);
    expect(hasInternalApiKey(headers(undefined), '')).toBe(false);
    expect(hasInternalApiKey(headers('bat-ky'), '')).toBe(false);
  });
});

describe('clientIp (địa chỉ để giới hạn tần suất)', () => {
  const request = (options: {
    ip?: string;
    cf?: string;
    peer?: string;
    trusts?: (address: string, index: number) => boolean;
  }): ProxyAwareRequest => ({
    ip: options.ip ?? '203.0.113.7',
    headers: options.cf === undefined ? {} : { 'cf-connecting-ip': options.cf },
    socket: { remoteAddress: options.peer ?? '10.0.0.5' },
    app: options.trusts
      ? { get: (name: string) => (name === 'trust proxy fn' ? options.trusts : undefined) }
      : undefined,
  });

  it('TRUST_PROXY tắt: luôn là req.ip, bỏ qua CF-Connecting-IP do khách tự gửi', () => {
    expect(clientIp(request({ cf: '198.51.100.1', trusts: () => false }))).toBe('203.0.113.7');
    expect(clientIp(request({ cf: '198.51.100.1' }))).toBe('203.0.113.7');
  });

  it('kết nối tới từ proxy được tin: lấy CF-Connecting-IP', () => {
    const trusts = (address: string) => address === '10.0.0.5';
    expect(clientIp(request({ cf: '198.51.100.1', trusts }))).toBe('198.51.100.1');
    expect(clientIp(request({ cf: ' 2001:db8::1 ', trusts }))).toBe('2001:db8::1');
  });

  it('kết nối tới thẳng từ máy không được tin: bỏ qua CF-Connecting-IP', () => {
    const trusts = (address: string) => address === '10.0.0.5';
    expect(clientIp(request({ cf: '198.51.100.1', peer: '198.51.100.99', trusts }))).toBe('203.0.113.7');
  });

  it('CF-Connecting-IP không phải địa chỉ IP: dùng req.ip', () => {
    expect(clientIp(request({ cf: 'không phải ip', trusts: () => true }))).toBe('203.0.113.7');
    expect(clientIp(request({ cf: '1.2.3.4, 5.6.7.8', trusts: () => true }))).toBe('203.0.113.7');
  });

  it('không có req.ip: dùng địa chỉ kết nối, rồi "unknown"', () => {
    expect(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.9' } })).toBe('10.0.0.9');
    expect(clientIp({ headers: {} })).toBe('unknown');
  });
});
