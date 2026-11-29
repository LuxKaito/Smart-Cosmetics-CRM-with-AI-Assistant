// Thông điệp TCP do dịch vụ booking (lịch hẹn tư vấn) nhận. Thêm enum hay giá trị mới ngay trong file này.
export enum BOOKING {
  /** Dịch vụ tư vấn đang nhận đặt (đọc từ `booking.services` của Cài đặt, chỉ mục `active`). */
  SERVICES = 'booking.services',
  /** Khung giờ của một dịch vụ trong một ngày, kèm còn chỗ hay không. */
  SLOTS = 'booking.slots',
  /** Khách đặt lịch (web hoặc chatbot). */
  CREATE = 'booking.create',
  /** Lịch hẹn của chính khách. */
  MY_LIST = 'booking.my.list',
  /** Một lịch hẹn của chính khách theo mã. */
  GET = 'booking.get',
  /** Khách đổi giờ lịch `confirmed` của mình; giữ nguyên mã lịch. */
  RESCHEDULE = 'booking.reschedule',
  /** Khách huỷ lịch `confirmed` của mình; bắt buộc lý do. */
  CANCEL = 'booking.cancel',
  /** Nhân viên xem lịch hẹn theo khoảng ngày (tối đa 7 ngày), kèm lưới giờ từ Cài đặt. */
  STAFF_LIST = 'booking.staff.list',
  /** Nhân viên đặt hộ khách đã có tài khoản (`source = staff`). */
  STAFF_CREATE = 'booking.staff.create',
  /** Nhân viên chốt hoàn thành / không đến, đổi giờ hoặc huỷ một lịch. */
  STAFF_UPDATE = 'booking.staff.update',
  /** Lịch confirmed sắp tới đang giữ ghế lớn hơn một số phòng cho trước (BFF hỏi trước khi admin bớt phòng tư vấn). */
  ROOMS_IN_USE = 'booking.rooms.in-use',
}
