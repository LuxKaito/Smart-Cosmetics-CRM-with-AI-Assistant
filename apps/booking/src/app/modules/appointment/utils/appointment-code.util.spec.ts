import { BOOKING_APPOINTMENT_CODE_PATTERN } from '@common/interfaces/gateway/booking/booking.dto';
import {
  codeStampOf,
  nextAppointmentCode,
  normalizeCode,
  numberOfCode,
  sameDayCodePattern,
} from './appointment-code.util';

describe('mã lịch hẹn LH-YYYYMMDD-NNN', () => {
  it('số kế tiếp = số lớn nhất của ngày + 1, ba chữ số, khớp mẫu của hợp đồng', () => {
    expect(nextAppointmentCode('2026-12-01', 0)).toBe('LH-20261201-001');
    expect(nextAppointmentCode('2026-12-01', 41)).toBe('LH-20261201-042');
    expect(BOOKING_APPOINTMENT_CODE_PATTERN.test(nextAppointmentCode('2026-12-01', 998))).toBe(true);
  });

  it('va chạm chỉ mục duy nhất: skip lấy số kế tiếp nữa', () => {
    expect(nextAppointmentCode('2026-12-01', 2, 1)).toBe('LH-20261201-004');
  });

  it('mẫu cùng ngày xét chung LH và LB (mã cũ của chatbot), không lẫn ngày khác', () => {
    const pattern = new RegExp(sameDayCodePattern('2026-10-16'));
    expect(pattern.test('LH-20261016-001')).toBe(true);
    expect(pattern.test('LB-20261016-002')).toBe(true);
    expect(pattern.test('LH-20261017-001')).toBe(false);
    expect(pattern.test('XX-20261016-001')).toBe(false);
  });

  it('numberOfCode, codeStampOf, normalizeCode', () => {
    expect(numberOfCode('LB-20261016-002')).toBe(2);
    expect(numberOfCode('lh-20261016-017')).toBe(17);
    expect(numberOfCode('DH000001')).toBeNull();
    expect(codeStampOf('2026-10-16')).toBe('20261016');
    expect(normalizeCode('  lh-20261016-001 ')).toBe('LH-20261016-001');
  });
});
