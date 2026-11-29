import { SlotDto } from '@common/interfaces/gateway/booking/booking.dto';
import { addDays, MINUTE_MS, toVnIso, vnDateOf, vnInstant, vnMinuteOfDay } from '../../../common/vn-time.util';
import { BookingProblem, BookingRules } from './booking-rules.util';

/** Một lịch `confirmed` đang giữ ghế `seat` trong `[startsAt, endsAt)`. */
export interface SeatInterval {
  /** id của lịch; dùng để bỏ qua chính lịch đang được đổi giờ. */
  id?: string;
  seat: number;
  startsAt: Date;
  endsAt: Date;
}

/** Hai khoảng nửa mở `[a, b)` và `[c, d)` có chồng nhau không: 09:00–09:30 và 09:30–10:00 KHÔNG chồng. */
export const overlaps = (startA: Date, endA: Date, startB: Date, endB: Date): boolean =>
  startA.getTime() < endB.getTime() && endA.getTime() > startB.getTime();

/** Ghế `seat` có rảnh SUỐT `[startsAt, endsAt)` không (nhân viên đặt hộ vào đúng ô đã bấm). */
export const isSeatFree = (
  busy: SeatInterval[],
  seat: number,
  startsAt: Date,
  endsAt: Date,
  excludeId?: string,
): boolean =>
  !busy.some(
    (item) =>
      item.seat === seat &&
      (excludeId === undefined || item.id !== excludeId) &&
      overlaps(item.startsAt, item.endsAt, startsAt, endsAt),
  );

/**
 * Ghế đầu tiên (1…consultants) còn rảnh SUỐT `[startsAt, endsAt)`; null khi mọi ghế đều có lịch chồng giờ.
 * Port `_insert_on_free_seat` của Python: thử lần lượt từng ghế, ghế nào không có lịch chồng thì lấy. Không đếm "số lịch
 * chồng giờ": một lịch dài chồng lên hai lịch ngắn nối tiếp nhau trên CÙNG một ghế chỉ chiếm một ghế, đếm thì ra hai.
 * `excludeId`: lịch đang được đổi giờ không tự chặn chính nó.
 */
export const findFreeSeat = (
  busy: SeatInterval[],
  startsAt: Date,
  endsAt: Date,
  consultants: number,
  excludeId?: string,
): number | null => {
  for (let seat = 1; seat <= consultants; seat += 1) {
    if (isSeatFree(busy, seat, startsAt, endsAt, excludeId)) return seat;
  }
  return null;
};

/** Ngày cuối cùng nhận lịch: hôm nay (giờ Việt Nam) + maxDaysAhead. */
export const lastBookableDate = (now: Date, maxDaysAhead: number): string => addDays(vnDateOf(now), maxDaysAhead);

/** Ngày `date` có nằm trong `[hôm nay, hôm nay + maxDaysAhead]` không. */
export const isDateInRange = (date: string, now: Date, maxDaysAhead: number): boolean =>
  date >= vnDateOf(now) && date <= lastBookableDate(now, maxDaysAhead);

/** Giờ mở và giờ đóng (giờ Việt Nam) của ngày `date`. */
export const dayWindow = (date: string, rules: BookingRules): { from: Date; to: Date } => ({
  from: vnInstant(date, rules.openMinutes),
  to: vnInstant(date, rules.closeMinutes),
});

export interface DaySlotsInput {
  date: string;
  rules: BookingRules;
  /** Thời lượng dịch vụ (phút). */
  minutes: number;
  now: Date;
  /** Lịch `confirmed` chồng lên giờ mở cửa của ngày đó. */
  busy: SeatInterval[];
}

/**
 * Mọi khung của một ngày: từ giờ mở, cách nhau `slotMinutes`, tới khung cuối kết thúc đúng hoặc trước giờ đóng.
 * `available` = còn ít nhất một ghế rảnh suốt thời lượng VÀ không trước `now + leadMinutes`.
 * Ngày ngoài `[hôm nay, hôm nay + maxDaysAhead]`: mảng rỗng (hợp đồng của BOOKING.SLOTS; Python báo lỗi PAST / TOO_FAR).
 */
export const daySlots = ({ date, rules, minutes, now, busy }: DaySlotsInput): SlotDto[] => {
  if (!isDateInRange(date, now, rules.maxDaysAhead)) return [];
  const earliest = now.getTime() + rules.leadMinutes * MINUTE_MS;
  const slots: SlotDto[] = [];
  for (let start = rules.openMinutes; start + minutes <= rules.closeMinutes; start += rules.slotMinutes) {
    const startsAt = vnInstant(date, start);
    const endsAt = vnInstant(date, start + minutes);
    const available =
      startsAt.getTime() >= earliest && findFreeSeat(busy, startsAt, endsAt, rules.consultants) !== null;
    slots.push({ startsAt: toVnIso(startsAt), endsAt: toVnIso(endsAt), available });
  }
  return slots;
};

export interface StartCheckOptions {
  /** false: nhân viên đổi giờ / đặt hộ, bỏ luật đặt trước `leadMinutes` (vẫn không cho giờ đã qua). */
  enforceLead?: boolean;
  /** false: nhân viên đổi giờ / đặt hộ, bỏ luật `maxDaysAhead`. */
  enforceMaxDays?: boolean;
}

/**
 * Kiểm tra tất định một giờ bắt đầu (port `_check_start` của Python, cùng thứ tự): PAST → TOO_SOON → TOO_FAR →
 * OUTSIDE_HOURS. Trả null khi hợp lệ. Khác Python: khung tính từ GIỜ MỞ CỬA (`(phút - open) % slotMinutes`), Python tính
 * theo phút của giờ (`minute % slot`), hai cách chỉ khác nhau khi giờ mở không tròn khung (vd. 09:15 với khung 30 phút).
 */
export const startProblemOf = (
  startsAt: Date,
  minutes: number,
  rules: BookingRules,
  now: Date,
  options: StartCheckOptions = {},
): BookingProblem | null => {
  const { enforceLead = true, enforceMaxDays = true } = options;
  if (startsAt.getTime() < now.getTime()) return 'PAST';
  if (enforceLead && startsAt.getTime() < now.getTime() + rules.leadMinutes * MINUTE_MS) return 'TOO_SOON';
  if (enforceMaxDays && vnDateOf(startsAt) > lastBookableDate(now, rules.maxDaysAhead)) return 'TOO_FAR';
  const start = vnMinuteOfDay(startsAt);
  const offGrid = (start - rules.openMinutes) % rules.slotMinutes !== 0;
  if (offGrid || start < rules.openMinutes || start + minutes > rules.closeMinutes) return 'OUTSIDE_HOURS';
  return null;
};
