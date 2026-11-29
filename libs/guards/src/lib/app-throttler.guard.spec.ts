import { AppThrottlerGuard } from './app-throttler.guard';

type TrackerGuard = { getTracker(req: Record<string, unknown>): Promise<string> };

// Chỉ thử getTracker: không cần dựng ThrottlerGuard đầy đủ (options, storage, reflector).
const guard = Object.create(AppThrottlerGuard.prototype) as TrackerGuard;

const request = (trusted: boolean) => ({
  ip: '10.0.0.5',
  headers: { 'cf-connecting-ip': '198.51.100.1' },
  socket: { remoteAddress: '10.0.0.5' },
  app: { get: (name: string) => (name === 'trust proxy fn' ? () => trusted : undefined) },
});

describe('AppThrottlerGuard.getTracker', () => {
  it('sau proxy được tin (Cloudflare): đếm theo CF-Connecting-IP', async () => {
    expect(await guard.getTracker(request(true))).toBe('198.51.100.1');
  });

  it('TRUST_PROXY tắt: đếm theo req.ip, bỏ qua header khách tự gửi', async () => {
    expect(await guard.getTracker(request(false))).toBe('10.0.0.5');
  });

  it('IPv6 gom theo dải như mặc định của @nestjs/throttler', async () => {
    const tracker = await guard.getTracker({ ip: '2001:db8:1:2:3:4:5:6', headers: {} });
    expect(tracker).not.toBe('2001:db8:1:2:3:4:5:6');
    expect(tracker).toBe(await guard.getTracker({ ip: '2001:db8:1:2:ffff:4:5:6', headers: {} }));
  });
});
