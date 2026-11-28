import { isReminderDue, ReminderCandidate } from './reminder.util';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-01T08:00:00+07:00');
const plus = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const candidate = (overrides: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  status: 'confirmed',
  startsAt: plus(23),
  reminderSentAt: null,
  scheduledAt: plus(-72),
  ...overrides,
});

describe('isReminderDue: chọn lịch để nhắc', () => {
  it('confirmed, chưa nhắc, bắt đầu trong 24 giờ tới, đặt trước giờ hẹn hơn 24 giờ: nhắc', () => {
    expect(isReminderDue(candidate(), NOW)).toBe(true);
    expect(isReminderDue(candidate({ startsAt: plus(24) }), NOW)).toBe(true);
  });

  it('còn hơn 24 giờ hoặc đã tới giờ: chưa / không nhắc', () => {
    expect(isReminderDue(candidate({ startsAt: plus(24.25) }), NOW)).toBe(false);
    expect(isReminderDue(candidate({ startsAt: NOW }), NOW)).toBe(false);
    expect(isReminderDue(candidate({ startsAt: plus(-1) }), NOW)).toBe(false);
  });

  it('đã nhắc rồi, hoặc lịch không còn confirmed: không nhắc', () => {
    expect(isReminderDue(candidate({ reminderSentAt: plus(-1) }), NOW)).toBe(false);
    expect(isReminderDue(candidate({ status: 'cancelled' }), NOW)).toBe(false);
    expect(isReminderDue(candidate({ status: 'completed' }), NOW)).toBe(false);
  });

  it('đặt / đổi giờ sát giờ hẹn (không trước hơn 24 giờ): thư xác nhận đã đủ, không nhắc', () => {
    // Giờ hẹn sau 23 giờ: đặt lúc now - 1 giờ thì trước giờ hẹn đúng 24 giờ, chưa "hơn".
    expect(isReminderDue(candidate({ scheduledAt: plus(-1) }), NOW)).toBe(false);
    expect(isReminderDue(candidate({ scheduledAt: plus(-1.01) }), NOW)).toBe(true);
    expect(isReminderDue(candidate({ scheduledAt: plus(-0.5) }), NOW)).toBe(false);
  });
});
