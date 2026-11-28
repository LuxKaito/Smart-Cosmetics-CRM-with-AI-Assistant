import { AppointmentDto } from '@common/interfaces/gateway/booking/booking.dto';
import { ShopInfoDto } from '@common/interfaces/gateway/settings/settings.dto';
import { VN_OFFSET_MS } from './vn-date.util';

// `GET /ai/appointments` và `/ai/appointments/:id` trước đây chuyển tiếp nguyên phản hồi của chatbot (snake_case, không
// bọc khuôn `{ success, data }`). Nay dữ liệu lấy từ dịch vụ booking (cùng nguồn với `/appointments/my`) nhưng vẫn trả
// đúng dạng cũ để trang "Lịch hẹn" hiện có của frontend không vỡ. Trang mới dùng thẳng `/appointments/*`.

/** Số lịch sắp tới tối đa (như chatbot), số lịch đã qua tối đa khi xem kèm lịch sử. */
export const LEGACY_UPCOMING_LIMIT = 20;
export const LEGACY_HISTORY_LIMIT = 50;

const WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

/** Phần cửa hàng dùng để in địa điểm, link chỉ đường, link Google Calendar; null khi chưa đọc được cài đặt. */
export type LegacyShop = Pick<ShopInfoDto, 'name' | 'address' | 'mapsUrl'> | null;

export interface LegacyAppointmentSummary {
  appointment_id: string;
  status: string;
  service_code: string;
  service: string;
  start: string;
  end: string;
  /** "Thứ Ba, 01/12/2026 · 09:00–09:30" */
  when: string;
  /** "01/12/2026" */
  date_label: string;
  /** "09:00 – 09:30" */
  time_label: string;
  minutes: number;
  location: string;
  note: string;
}

export interface LegacyAppointmentDetail extends Omit<LegacyAppointmentSummary, 'when'> {
  weekday: string;
  customer_name: string;
  gcal_url: string;
  maps_url: string;
  /** confirmed | upcoming (từ ngày hẹn trở đi) | completed | cancelled (gồm cả không đến) */
  stage: string;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** Các phần ngày giờ theo giờ Việt Nam của một thời điểm. */
const vnParts = (iso: string) => {
  const local = new Date(new Date(iso).getTime() + VN_OFFSET_MS);
  return {
    date: `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`,
    day: local.toISOString().slice(0, 10),
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
    weekday: WEEKDAYS[local.getUTCDay()],
  };
};

/** "Tên — địa chỉ", như chatbot in trên thẻ lịch hẹn; chưa có cài đặt thì rỗng. */
const locationOf = (shop: LegacyShop): string => (shop ? `${shop.name} — ${shop.address}` : '');

/** Link chỉ đường: `mapsUrl` của cài đặt, trống thì tìm trên Google Maps theo tên + địa chỉ. */
const directionsOf = (shop: LegacyShop): string => {
  if (!shop) return '';
  return (
    shop.mapsUrl ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${shop.name} ${shop.address}`)}`
  );
};

/** "20261201T020000Z": dạng thời điểm của link mẫu Google Calendar. */
const gcalStamp = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** Link "Thêm vào Google Calendar" (mẫu sự kiện), cùng nội dung chatbot từng tạo. */
export const googleCalendarUrlOf = (appointment: AppointmentDto, shop: LegacyShop): string => {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: shop ? `${appointment.serviceName} — ${shop.name}` : appointment.serviceName,
    dates: `${gcalStamp(appointment.startsAt)}/${gcalStamp(appointment.endsAt)}`,
    details: `${appointment.serviceName}${shop ? ` tại ${shop.name}` : ''}. Mã lịch hẹn: ${appointment.code}.`,
    location: shop ? `${shop.name}, ${shop.address}` : '',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

/** Một lịch hẹn của booking ở dạng danh sách cũ của chatbot. */
export const toLegacySummary = (appointment: AppointmentDto, shop: LegacyShop): LegacyAppointmentSummary => {
  const start = vnParts(appointment.startsAt);
  const end = vnParts(appointment.endsAt);
  return {
    appointment_id: appointment.code,
    status: appointment.status,
    service_code: appointment.serviceCode,
    service: appointment.serviceName,
    start: appointment.startsAt,
    end: appointment.endsAt,
    when: `${start.weekday}, ${start.date} · ${start.time}–${end.time}`,
    date_label: start.date,
    time_label: `${start.time} – ${end.time}`,
    minutes: appointment.durationMinutes,
    location: locationOf(shop),
    note: appointment.note ?? '',
  };
};

/** Một lịch hẹn của booking ở dạng chi tiết cũ của chatbot. */
export const toLegacyDetail = (
  appointment: AppointmentDto,
  shop: LegacyShop,
  now: Date = new Date(),
): LegacyAppointmentDetail => {
  // Trang chi tiết cũ không có `when`.
  const summary: Partial<LegacyAppointmentSummary> = { ...toLegacySummary(appointment, shop) };
  delete summary.when;
  const start = vnParts(appointment.startsAt);
  const today = new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
  const stage =
    appointment.status === 'completed'
      ? 'completed'
      : appointment.status === 'cancelled' || appointment.status === 'no_show'
        ? 'cancelled'
        : start.day <= today
          ? 'upcoming'
          : 'confirmed';
  return {
    ...(summary as Omit<LegacyAppointmentSummary, 'when'>),
    weekday: start.weekday,
    customer_name: appointment.customerName ?? '',
    gcal_url: googleCalendarUrlOf(appointment, shop),
    maps_url: directionsOf(shop),
    stage,
  };
};

/**
 * Chọn lịch như chatbot từng trả: mặc định chỉ lịch `confirmed` chưa kết thúc, sớm nhất trước (tối đa 20);
 * `includePast`: thêm lịch sử (đã qua, đã huỷ, đã chốt), mới nhất trước (tối đa 50), sau phần sắp tới.
 * @param items lịch của khách từ `booking.my.list` (giờ hẹn mới nhất trước)
 */
export const selectLegacyAppointments = (
  items: AppointmentDto[],
  includePast: boolean,
  now: Date = new Date(),
): AppointmentDto[] => {
  const nowMs = now.getTime();
  const upcoming = items
    .filter((item) => item.status === 'confirmed' && new Date(item.endsAt).getTime() > nowMs)
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
    .slice(0, LEGACY_UPCOMING_LIMIT);
  if (!includePast) return upcoming;

  const shown = new Set(upcoming.map((item) => item.code));
  const history = [...items]
    .sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime())
    .filter((item) => !shown.has(item.code))
    .slice(0, LEGACY_HISTORY_LIMIT);
  return [...upcoming, ...history];
};
