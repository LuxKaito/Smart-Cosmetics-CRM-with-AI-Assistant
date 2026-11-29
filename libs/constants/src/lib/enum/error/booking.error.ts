// Mã lỗi của dịch vụ booking (lịch hẹn tư vấn) và thông báo tiếng Việt tương ứng. Thêm mã mới ngay trong file này.
export const BOOKING_ERRORS = {
  SERVICE_NOT_FOUND: 'Không tìm thấy dịch vụ tư vấn hoặc dịch vụ đã ngừng nhận lịch.',
  SLOT_UNAVAILABLE: 'Khung giờ này đã hết chỗ hoặc không còn nhận lịch, vui lòng chọn giờ khác.',
  BOOKING_LIMIT_REACHED: 'Bạn đã có đủ số lịch hẹn đang chờ. Vui lòng đổi hoặc huỷ một lịch cũ trước khi đặt thêm.',
  BOOKING_TOO_LATE: 'Đã quá thời hạn để đặt, đổi hoặc huỷ lịch vào giờ này. Vui lòng liên hệ cửa hàng để được hỗ trợ.',
  APPOINTMENT_NOT_FOUND: 'Không tìm thấy lịch hẹn.',
  INVALID_APPOINTMENT_STATUS: 'Lịch hẹn không thể thao tác ở trạng thái hiện tại.',
  // Nhân viên đặt hộ: chỉ đặt cho khách đã có tài khoản và không bị khoá.
  CUSTOMER_NOT_FOUND: 'Không tìm thấy khách hàng với mã này.',
  CUSTOMER_BLOCKED: 'Tài khoản khách hàng này đang bị khoá nên không đặt lịch hộ được.',
  // Admin bớt phòng tư vấn khi các phòng cuối danh sách còn lịch chưa diễn ra (BFF hỏi booking trước khi lưu Cài đặt).
  BOOKING_ROOMS_IN_USE:
    'Còn lịch hẹn sắp tới ở phòng tư vấn sắp bỏ. Hãy đổi giờ hoặc huỷ các lịch đó (trang Lịch hẹn) trước khi bớt phòng.',
} as const;
