import { rulesOf } from '../testing/fixtures';
import { daySlots, findFreeSeat, isDateInRange, isSeatFree, SeatInterval, startProblemOf } from './slot.util';

const at = (iso: string) => new Date(iso);
const vn = (date: string, time: string) => at(`${date}T${time}:00+07:00`);
const busy = (seat: number, date: string, from: string, to: string, id?: string): SeatInterval => ({
  id,
  seat,
  startsAt: vn(date, from),
  endsAt: vn(date, to),
});

const NOW = vn('2026-12-01', '08:00');
const DAY = '2026-12-02';

describe('findFreeSeat: giờ trống tính theo ghế', () => {
  it('lịch dài chồng hai lịch ngắn nối tiếp trên CÙNG một ghế: ghế còn lại vẫn trống (đếm số lịch chồng sẽ ra hết chỗ)', () => {
    const taken = [busy(1, DAY, '09:00', '09:30'), busy(1, DAY, '09:30', '10:00')];

    // 2 lịch chồng lên 09:00–10:00, consultants = 2: cách đếm của find_slots bên Python báo hết chỗ.
    expect(findFreeSeat(taken, vn(DAY, '09:00'), vn(DAY, '10:00'), 2)).toBe(2);
  });

  it('hai lịch ngắn nối tiếp trên HAI ghế khác nhau: không ghế nào rảnh suốt 60 phút', () => {
    const taken = [busy(1, DAY, '09:00', '09:30'), busy(2, DAY, '09:30', '10:00')];

    expect(findFreeSeat(taken, vn(DAY, '09:00'), vn(DAY, '10:00'), 2)).toBeNull();
    expect(findFreeSeat(taken, vn(DAY, '09:00'), vn(DAY, '09:30'), 2)).toBe(2);
  });

  it('khoảng nửa mở: lịch kết thúc 09:30 không chặn lịch bắt đầu 09:30', () => {
    expect(findFreeSeat([busy(1, DAY, '09:00', '09:30')], vn(DAY, '09:30'), vn(DAY, '10:00'), 1)).toBe(1);
  });

  it('lịch đang đổi giờ không tự chặn chính nó', () => {
    const taken = [busy(1, DAY, '10:00', '10:45', 'a-1')];

    expect(findFreeSeat(taken, vn(DAY, '10:30'), vn(DAY, '11:15'), 1)).toBeNull();
    expect(findFreeSeat(taken, vn(DAY, '10:30'), vn(DAY, '11:15'), 1, 'a-1')).toBe(1);
  });

  it('lịch còn giữ ghế ngoài 1…consultants (admin vừa bớt phòng) vẫn chiếm một phòng: không nhận quá số phòng', () => {
    // Còn 1 phòng; lịch cũ ở ghế 3 vẫn diễn ra 09:00–09:30 nên không còn chỗ.
    expect(findFreeSeat([busy(3, DAY, '09:00', '09:30')], vn(DAY, '09:00'), vn(DAY, '09:30'), 1)).toBeNull();
    // Hết giờ của lịch cũ thì phòng lại trống.
    expect(findFreeSeat([busy(3, DAY, '09:00', '09:30')], vn(DAY, '09:30'), vn(DAY, '10:00'), 1)).toBe(1);
  });

  it('lịch ngoài số phòng được xếp vào phòng còn trống, phòng còn lại vẫn nhận lịch', () => {
    // 2 phòng: ghế 1 bận và lịch cũ ở ghế 4 chiếm phòng 2 → hết chỗ. Chỉ có lịch ghế 4: nó chiếm phòng 1, còn phòng 2.
    const taken = [busy(1, DAY, '09:00', '10:00'), busy(4, DAY, '09:00', '10:00')];
    expect(findFreeSeat(taken, vn(DAY, '09:00'), vn(DAY, '09:30'), 2)).toBeNull();
    expect(findFreeSeat([busy(4, DAY, '09:00', '10:00')], vn(DAY, '09:00'), vn(DAY, '09:30'), 2)).toBe(2);
  });

  it('lịch ngoài số phòng đang được đổi giờ không tự chặn chính nó', () => {
    expect(findFreeSeat([busy(3, DAY, '09:00', '09:30', 'old')], vn(DAY, '09:00'), vn(DAY, '09:30'), 1, 'old')).toBe(1);
  });

  it('đã quá số phòng từ trước (bớt phòng khi đang kín lịch): chặn mọi phòng suốt giờ của lịch thừa', () => {
    const taken = [busy(1, DAY, '09:00', '09:30'), busy(2, DAY, '09:00', '10:00'), busy(3, DAY, '09:00', '10:00')];
    // 2 phòng, 3 lịch 09:00–09:30: lịch ghế 3 không xếp được vào đâu nên vẫn chặn tới 10:00.
    expect(findFreeSeat(taken, vn(DAY, '09:30'), vn(DAY, '10:00'), 2)).toBeNull();
    expect(findFreeSeat(taken, vn(DAY, '10:00'), vn(DAY, '10:30'), 2)).toBe(1);
  });
});

describe('isSeatFree: nhân viên đặt hộ vào đúng phòng', () => {
  it('phòng trống theo ghế nhưng lịch ngoài số phòng đã chiếm phòng đó: không trống', () => {
    // 2 phòng, ghế 1 bận, lịch cũ ghế 3 được xếp vào phòng 2.
    const taken = [busy(1, DAY, '09:00', '10:00'), busy(3, DAY, '09:00', '10:00')];
    expect(isSeatFree(taken, 2, vn(DAY, '09:00'), vn(DAY, '09:30'), undefined, 2)).toBe(false);
    expect(isSeatFree([busy(1, DAY, '09:00', '10:00')], 2, vn(DAY, '09:00'), vn(DAY, '09:30'), undefined, 2)).toBe(
      true,
    );
  });
});

describe('daySlots', () => {
  it('khung từ giờ mở tới khung cuối kết thúc đúng giờ đóng; giờ ISO có +07:00', () => {
    const slots = daySlots({ date: DAY, rules: rulesOf(), minutes: 30, now: NOW, busy: [] });

    expect(slots[0]).toEqual({
      startsAt: '2026-12-02T09:00:00+07:00',
      endsAt: '2026-12-02T09:30:00+07:00',
      available: true,
    });
    expect(slots[slots.length - 1].startsAt).toBe('2026-12-02T19:30:00+07:00');
    expect(slots).toHaveLength(22);
    // Dịch vụ 45 phút: khung cuối 19:00 (kết thúc 19:45 ≤ 20:00), 19:30 thì quá giờ đóng.
    const routine = daySlots({ date: DAY, rules: rulesOf(), minutes: 45, now: NOW, busy: [] });
    expect(routine[routine.length - 1].startsAt).toBe('2026-12-02T19:00:00+07:00');
  });

  it('khung hết ghế thì available = false, theo ghế chứ không theo số lịch chồng', () => {
    const taken = [busy(1, DAY, '09:00', '09:30'), busy(1, DAY, '09:30', '10:00'), busy(2, DAY, '09:00', '09:30')];
    const slots = daySlots({ date: DAY, rules: rulesOf(), minutes: 60, now: NOW, busy: taken });

    expect(slots.find((slot) => slot.startsAt.includes('T09:00'))?.available).toBe(false);
    // 09:30–10:30: ghế 2 rảnh từ 09:30.
    expect(slots.find((slot) => slot.startsAt.includes('T09:30'))?.available).toBe(true);
  });

  it('hôm nay: khung trước now + leadMinutes không nhận', () => {
    const slots = daySlots({ date: '2026-12-01', rules: rulesOf(), minutes: 30, now: NOW, busy: [] });

    expect(slots.filter((slot) => !slot.available).map((slot) => slot.startsAt.slice(11, 16))).toEqual([
      '09:00',
      '09:30',
    ]);
    expect(slots.find((slot) => slot.available)?.startsAt).toBe('2026-12-01T10:00:00+07:00');
  });

  it('ngày đã qua hoặc quá maxDaysAhead: mảng rỗng', () => {
    expect(daySlots({ date: '2026-11-30', rules: rulesOf(), minutes: 30, now: NOW, busy: [] })).toEqual([]);
    expect(daySlots({ date: '2026-12-16', rules: rulesOf(), minutes: 30, now: NOW, busy: [] })).toEqual([]);
    expect(daySlots({ date: '2026-12-15', rules: rulesOf(), minutes: 30, now: NOW, busy: [] })).not.toEqual([]);
  });

  it('isDateInRange theo ngày Việt Nam: 23:30 UTC đã là hôm sau', () => {
    const lateNight = at('2026-11-30T23:30:00Z'); // 06:30 ngày 01/12 ở Việt Nam
    expect(isDateInRange('2026-11-30', lateNight, 14)).toBe(false);
    expect(isDateInRange('2026-12-01', lateNight, 14)).toBe(true);
  });
});

describe('startProblemOf: cùng thứ tự với _check_start của Python', () => {
  const rules = rulesOf();

  it.each([
    ['2026-11-30T10:00', 'PAST'],
    ['2026-12-01T09:00', 'TOO_SOON'],
    ['2026-12-16T10:00', 'TOO_FAR'],
    ['2026-12-02T08:30', 'OUTSIDE_HOURS'],
    ['2026-12-02T19:45', 'OUTSIDE_HOURS'],
    ['2026-12-02T14:10', 'OUTSIDE_HOURS'],
  ])('%s → %s', (start, problem) => {
    expect(startProblemOf(at(`${start}:00+07:00`), 30, rules, NOW)).toBe(problem);
  });

  it('giờ hợp lệ: null; đúng lead time (now + 120 phút) vẫn nhận', () => {
    expect(startProblemOf(vn(DAY, '14:00'), 30, rules, NOW)).toBeNull();
    expect(startProblemOf(vn('2026-12-01', '10:00'), 30, rules, NOW)).toBeNull();
    expect(startProblemOf(vn('2026-12-15', '19:30'), 30, rules, NOW)).toBeNull();
  });

  it('nhân viên đổi giờ: bỏ lead time và maxDaysAhead, vẫn chặn giờ đã qua và ngoài giờ', () => {
    const staff = { enforceLead: false, enforceMaxDays: false };
    expect(startProblemOf(vn('2026-12-01', '09:00'), 30, rules, NOW, staff)).toBeNull();
    expect(startProblemOf(vn('2026-12-30', '09:00'), 30, rules, NOW, staff)).toBeNull();
    expect(startProblemOf(vn('2026-11-30', '09:00'), 30, rules, NOW, staff)).toBe('PAST');
    expect(startProblemOf(vn(DAY, '19:45'), 30, rules, NOW, staff)).toBe('OUTSIDE_HOURS');
  });

  it('khung tính từ giờ mở cửa: mở 09:15, khung 30 phút thì 09:45 hợp lệ, 10:00 lệch khung', () => {
    const odd = rulesOf({ openMinutes: 9 * 60 + 15 });
    expect(startProblemOf(vn(DAY, '09:45'), 30, odd, NOW)).toBeNull();
    expect(startProblemOf(vn(DAY, '10:00'), 30, odd, NOW)).toBe('OUTSIDE_HOURS');
  });
});
