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

const seatFree = (busy: SeatInterval[], seat: number, startsAt: Date, endsAt: Date): boolean =>
  !busy.some((item) => item.seat === seat && overlaps(item.startsAt, item.endsAt, startsAt, endsAt));

const firstFreeSeat = (busy: SeatInterval[], startsAt: Date, endsAt: Date, consultants: number): number | null => {
  for (let seat = 1; seat <= consultants; seat += 1) {
    if (seatFree(busy, seat, startsAt, endsAt)) return seat;
  }
  return null;
};

/**
 * Lịch `confirmed` còn giữ ghế NGOÀI 1…consultants (admin bớt phòng tư vấn khi đã có lịch ở các phòng cuối) vẫn là một
 * buổi tư vấn thật nên vẫn chiếm một phòng: mỗi lịch như vậy được xếp tạm (chỉ khi tính, không ghi database) vào phòng
 * đầu tiên còn trống suốt giờ của nó. Không còn phòng nào (đã quá số phòng từ trước) thì nó chặn MỌI phòng suốt giờ của
 * nó, để không nhận thêm lịch nào chồng giờ đó. Bỏ `excludeId` trước khi xếp: lịch đang đổi giờ không tự chặn mình.
 */
export const effectiveBusy = (busy: SeatInterval[], consultants: number, excludeId?: string): SeatInterval[] => {
  const own = busy.filter((item) => excludeId === undefined || item.id !== excludeId);
  const placed = own.filter((item) => item.seat >= 1 && item.seat <= consultants);
  const overflow = own
    .filter((item) => !(item.seat >= 1 && item.seat <= consultants))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.seat - b.seat);
  for (const item of overflow) {
    const seat = firstFreeSeat(placed, item.startsAt, item.endsAt, consultants);
    if (seat !== null) placed.push({ ...item, seat });
    else for (let all = 1; all <= consultants; all += 1) placed.push({ ...item, seat: all });
  }
  return placed;
};

/**
 * Ghế `seat` có rảnh SUỐT `[startsAt, endsAt)` không (nhân viên đặt hộ vào đúng ô đã bấm). Có `consultants` thì tính cả
 * lịch còn giữ ghế ngoài số phòng (xem `effectiveBusy`).
 */
export const isSeatFree = (
  busy: SeatInterval[],
  seat: number,
  startsAt: Date,
  endsAt: Date,
  excludeId?: string,
  consultants?: number,
): boolean => {
  const rooms = consultants ?? Math.max(seat, ...busy.map((item) => item.seat));
  return seatFree(effectiveBusy(busy, rooms, excludeId), seat, startsAt, endsAt);
};

/**
 * Ghế đầu tiên (1…consultants) còn rảnh SUỐT `[startsAt, endsAt)`; null khi mọi ghế đều có lịch chồng giờ.
 * Port `_insert_on_free_seat` của Python: thử lần lượt từng ghế, ghế nào không có lịch chồng thì lấy. Không đếm "số lịch
 * chồng giờ": một lịch dài chồng lên hai lịch ngắn nối tiếp nhau trên CÙNG một ghế chỉ chiếm một ghế, đếm thì ra hai.
 * `excludeId`: lịch đang được đổi giờ không tự chặn chính nó. Lịch còn giữ ghế ngoài số phòng vẫn chiếm chỗ (`effectiveBusy`).
 */
export const findFreeSeat = (
  busy: SeatInterval[],
  startsAt: Date,
  endsAt: Date,
  consultants: number,
  excludeId?: string,
): number | null => firstFreeSeat(effectiveBusy(busy, consultants, excludeId), startsAt, endsAt, consultants);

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
