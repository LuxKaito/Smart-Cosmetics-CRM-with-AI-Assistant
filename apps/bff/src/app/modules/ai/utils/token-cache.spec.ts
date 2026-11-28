import { TokenCache } from './token-cache';

describe('TokenCache', () => {
  let now = 1_000_000;
  const clock = () => now;

  beforeEach(() => {
    now = 1_000_000;
  });

  it('trả token còn hạn, tính cả khoảng dự phòng trước lúc hết hạn', () => {
    const cache = new TokenCache({ marginMs: 60_000, maxEntries: 10, now: clock });
    cache.set('KH0001', 'token-1', 600);
    expect(cache.get('KH0001')).toBe('token-1');
    now += 539_000;
    expect(cache.get('KH0001')).toBe('token-1');
    // Còn dưới 60 giây: coi như hết hạn để một yêu cầu dài không mang token sắp chết.
    now += 2_000;
    expect(cache.get('KH0001')).toBeUndefined();
  });

  it('mỗi danh tính một token riêng', () => {
    const cache = new TokenCache({ marginMs: 0, maxEntries: 10, now: clock });
    cache.set('KH0001', 'a', 600);
    cache.set('guest:abc', 'b', 600);
    expect(cache.get('KH0001')).toBe('a');
    expect(cache.get('guest:abc')).toBe('b');
    expect(cache.get('KH0002')).toBeUndefined();
  });

  it('token có hạn ngắn hơn khoảng dự phòng thì không lưu', () => {
    const cache = new TokenCache({ marginMs: 60_000, maxEntries: 10, now: clock });
    cache.set('KH0001', 'a', 30);
    expect(cache.get('KH0001')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('xoá được một danh tính (khi chatbot báo token không hợp lệ)', () => {
    const cache = new TokenCache({ marginMs: 0, maxEntries: 10, now: clock });
    cache.set('KH0001', 'a', 600);
    cache.delete('KH0001');
    expect(cache.get('KH0001')).toBeUndefined();
  });

  it('không phình vô hạn: dọn mục hết hạn rồi bỏ mục cũ nhất khi đầy', () => {
    const cache = new TokenCache({ marginMs: 0, maxEntries: 3, now: clock });
    cache.set('a', '1', 10);
    cache.set('b', '2', 600);
    cache.set('c', '3', 600);
    now += 20_000;
    cache.set('d', '4', 600);
    expect(cache.size).toBe(3);
    expect(cache.get('a')).toBeUndefined();
    cache.set('e', '5', 600);
    expect(cache.size).toBe(3);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('e')).toBe('5');
  });
});
