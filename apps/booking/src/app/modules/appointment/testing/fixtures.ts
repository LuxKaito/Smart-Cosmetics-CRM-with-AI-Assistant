import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { BookingCustomerTcpRequest } from '@common/interfaces/tcp/booking';
import { rpcError } from '@common/utils/rpc.util';
import { Clock } from '../../../common/clock';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { BookingRules } from '../utils/booking-rules.util';

// Dữ liệu và bản giả dùng chung của bộ test booking (không module nào của ứng dụng import).

/** Quy tắc như cài đặt khởi tạo: 09:00–20:00, khung 30 phút, 2 phòng tư vấn, đặt trước 120 phút, 14 ngày, 2 lịch. */
export const rulesOf = (overrides: Partial<BookingRules> = {}): BookingRules => ({
  openMinutes: 9 * 60,
  closeMinutes: 20 * 60,
  slotMinutes: 30,
  consultants: 2,
  rooms: ['Phòng tư vấn 1', 'Phòng tư vấn 2'],
  leadMinutes: 120,
  maxDaysAhead: 14,
  maxActivePerCustomer: 2,
  services: [
    {
      code: 'soi_da',
      name: 'Soi da & tư vấn 1:1',
      minutes: 30,
      description: 'Soi da bằng máy',
      prepare: ['Không trang điểm'],
      active: true,
    },
    { code: 'tu_van_routine', name: 'Tư vấn routine', minutes: 45, description: '', prepare: [], active: true },
    { code: 'tam_ngung', name: 'Dịch vụ tạm ngừng', minutes: 60, description: '', prepare: [], active: false },
  ],
  ...overrides,
});

/** Đồng hồ đặt tay được. */
export class FakeClock extends Clock {
  constructor(public current: Date) {
    super();
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(iso: string): void {
    this.current = new Date(iso);
  }
}

/** Cài đặt giả: `rules = null` là catalog chưa từng đọc được (SETTINGS_UNAVAILABLE 503). */
export class FakeSettings {
  constructor(public rules: BookingRules | null) {}

  async get(): Promise<BookingRules> {
    if (!this.rules) throw rpcError('SETTINGS_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, { service: 'catalog' });
    return this.rules;
  }

  async getOrNull(): Promise<BookingRules | null> {
    return this.rules;
  }

  asGateway(): SettingsGateway {
    return this as unknown as SettingsGateway;
  }
}

export const customer = (
  code: string,
  overrides: Partial<BookingCustomerTcpRequest> = {},
): BookingCustomerTcpRequest => ({
  customerCode: code,
  customerName: `Khách ${code}`,
  customerEmail: `${code.toLowerCase()}@example.test`,
  customerPhone: '0900000000',
  source: 'web',
  actor: { role: 'customer', id: code, email: `${code.toLowerCase()}@example.test` },
  ...overrides,
});

export const staffActor = { role: 'staff' as const, id: 'u-1', email: 'staff@luxberry.local' };

/** Lỗi nghiệp vụ mà một lời gọi ném ra: `{ code, statusCode, details }`. */
export const errorOf = async (
  promise: Promise<unknown>,
): Promise<{ code: string; statusCode: number; details?: Record<string, unknown> }> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) {
      return error.getError() as { code: string; statusCode: number; details?: Record<string, unknown> };
    }
    throw error;
  }
  throw new Error('Lời gọi không ném lỗi');
};
