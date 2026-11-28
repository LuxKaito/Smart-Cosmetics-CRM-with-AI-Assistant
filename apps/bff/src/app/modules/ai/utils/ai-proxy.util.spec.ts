import {
  buildUpstreamHeaders,
  buildUpstreamPath,
  bodyLimitOf,
  isEventStream,
  isTokenRejection,
  isValidGuestId,
  newGuestId,
  pickResponseHeaders,
} from './ai-proxy.util';

describe('buildUpstreamPath', () => {
  it('ghép tiền tố API của chatbot với các đoạn đường dẫn', () => {
    expect(buildUpstreamPath('/api/v1', ['chat', 'stream'])).toBe('/api/v1/chat/stream');
    expect(buildUpstreamPath('/api/v1/', ['skin', 'analyses', 'SA-20261127-ab12cd', 'photo'], 'pose=front')).toBe(
      '/api/v1/skin/analyses/SA-20261127-ab12cd/photo?pose=front',
    );
    expect(buildUpstreamPath('/api/v1', ['appointments', 'LB-20261015-001'])).toBe(
      '/api/v1/appointments/LB-20261015-001',
    );
    expect(buildUpstreamPath('/api/v1', ['memory', 'UF-0a1b2c3d4e5f'])).toBe('/api/v1/memory/UF-0a1b2c3d4e5f');
  });

  it.each([
    [['chat', 'threads', '..']],
    [['chat', 'threads', '.']],
    [['chat', 'threads', '../../auth/dev-login']],
    [['chat', 'threads', '..%2F..%2Fauth%2Fdev-login']],
    [['chat', 'threads', 'a/b']],
    [['chat', 'threads', 'a\\b']],
    [['chat', 'threads', 'a?x=1']],
    [['chat', 'threads', 'a#b']],
    [['chat', 'threads', '']],
    [['chat', 'threads', 'a b']],
    [['chat', 'threads', 'x'.repeat(200)]],
  ])('trả null khi một đoạn có thể đổi hướng đường dẫn: %j', (segments) => {
    expect(buildUpstreamPath('/api/v1', segments)).toBeNull();
  });
});

describe('buildUpstreamHeaders', () => {
  it('gắn token của chatbot và chỉ chuyển các header cần thiết', () => {
    const headers = buildUpstreamHeaders({
      incoming: {
        accept: 'text/event-stream',
        cookie: 'access_token=bí-mật; ai_guest=abc',
        authorization: 'Bearer token-của-keycloak',
        'accept-encoding': 'gzip, br',
        'content-length': '42',
        'x-forwarded-for': '1.2.3.4',
      },
      token: 'chatbot-jwt',
      contentType: 'application/json',
      contentLength: 42,
      requestId: 'p-1',
    });
    expect(headers).toEqual({
      accept: 'text/event-stream',
      authorization: 'Bearer chatbot-jwt',
      // identity: không cho chatbot nén, để từng mảnh SSE đi thẳng tới trình duyệt.
      'accept-encoding': 'identity',
      'content-type': 'application/json',
      'content-length': '42',
      'x-request-id': 'p-1',
    });
  });

  it('không có thân thì không gửi content-type, content-length', () => {
    const headers = buildUpstreamHeaders({ incoming: {}, token: 't' });
    expect(headers).toEqual({ accept: 'application/json', authorization: 'Bearer t', 'accept-encoding': 'identity' });
  });
});

describe('pickResponseHeaders', () => {
  it('giữ kiểu nội dung và các header có nghĩa với trình duyệt, bỏ header nối tiếp', () => {
    const picked = pickResponseHeaders({
      'content-type': 'application/json',
      'content-length': '17',
      'www-authenticate': 'Bearer',
      'cache-control': 'private, max-age=60',
      'transfer-encoding': 'chunked',
      connection: 'keep-alive',
      server: 'uvicorn',
      'set-cookie': ['a=b'],
    });
    expect(picked).toEqual({
      'content-type': 'application/json',
      'content-length': '17',
      'www-authenticate': 'Bearer',
      'cache-control': 'private, max-age=60',
    });
  });

  it('luồng SSE: cấm đệm và cấm biến đổi ở mọi tầng trung gian', () => {
    const picked = pickResponseHeaders({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    });
    expect(picked).toEqual({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
  });
});

describe('isEventStream', () => {
  it('nhận ra text/event-stream kể cả khi có charset', () => {
    expect(isEventStream('text/event-stream; charset=utf-8')).toBe(true);
    expect(isEventStream('application/json')).toBe(false);
    expect(isEventStream(undefined)).toBe(false);
  });
});

describe('bodyLimitOf', () => {
  const limits = { maxBodyBytes: 1000, maxImageBodyBytes: 24_000_000 };

  it('đường nhận ảnh (skin, vision) có giới hạn lớn, còn lại giới hạn nhỏ', () => {
    expect(bodyLimitOf(['skin', 'analyses'], limits)).toBe(24_000_000);
    expect(bodyLimitOf(['vision', 'kind'], limits)).toBe(24_000_000);
    expect(bodyLimitOf(['chat', 'stream'], limits)).toBe(1000);
    expect(bodyLimitOf(['account', 'email'], limits)).toBe(1000);
  });
});

describe('mã phiên khách vãng lai', () => {
  it('sinh mã ngẫu nhiên 32 ký tự hex, mỗi lần một khác', () => {
    const first = newGuestId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(newGuestId()).not.toBe(first);
    expect(isValidGuestId(first)).toBe(true);
  });

  it.each([
    '',
    'ngắn',
    'guest:abc',
    'a'.repeat(200),
    'abc def 0123456789abcdef',
    '../../etc/passwd0000000000',
    undefined,
    123,
  ])('từ chối cookie sai dạng: %p', (value) => {
    expect(isValidGuestId(value)).toBe(false);
  });
});

describe('isTokenRejection', () => {
  it('401 vì token hỏng hoặc hết hạn: bỏ token đang lưu', () => {
    expect(isTokenRejection(401, '{"code":"INVALID_TOKEN","message":"Token không hợp lệ."}')).toBe(true);
    expect(isTokenRejection(401, '{"code":"TOKEN_EXPIRED"}')).toBe(true);
    // Thân lạ hoặc rỗng: coi như token bị từ chối, xin token mới không sai nghiệp vụ.
    expect(isTokenRejection(401, '')).toBe(true);
    expect(isTokenRejection(401, 'không phải JSON')).toBe(true);
  });

  it('401 LOGIN_REQUIRED (khách vãng lai gọi chức năng của khách hàng): token vẫn tốt, giữ lại', () => {
    expect(isTokenRejection(401, '{"code":"LOGIN_REQUIRED","message":"Chức năng này cần đăng nhập."}')).toBe(false);
  });

  it('mã khác 401: không liên quan tới token', () => {
    expect(isTokenRejection(403, '{"code":"INVALID_TOKEN"}')).toBe(false);
    expect(isTokenRejection(404, '{"code":"THREAD_NOT_FOUND"}')).toBe(false);
  });
});
