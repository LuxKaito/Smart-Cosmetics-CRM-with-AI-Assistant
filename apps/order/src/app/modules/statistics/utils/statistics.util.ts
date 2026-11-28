import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_METHOD_LABELS } from '@common/constants/enum/order.enum';
import { OverviewStatusStatDto, RevenuePointDto } from '@common/interfaces/gateway/statistics/statistics.dto';
import { addDays } from '../../../common/vn-time.util';
import { ORDER_STATUS_LABELS } from '../../order/utils/order-state.util';

export interface DailyRow {
  /** yyyy-mm-dd theo giờ Việt Nam. */
  day: string;
  revenue: number;
  orders: number;
}

export interface MonthlyRow {
  month: number;
  revenue: number;
  orders: number;
}

export interface CountRow<TKey extends string> {
  key: TKey;
  count: number;
}

/** Biểu đồ theo ngày: đủ mọi ngày từ `from` tới `to` (yyyy-mm-dd), ngày không có đơn là 0. */
export const fillDailySeries = (from: string, to: string, rows: DailyRow[]): RevenuePointDto[] => {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const series: RevenuePointDto[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const row = byDay.get(day);
    series.push({
      date: `${day.slice(8, 10)}/${day.slice(5, 7)}`,
      revenue: row?.revenue ?? 0,
      orders: row?.orders ?? 0,
    });
  }
  return series;
};

export const fillMonthlySeries = (rows: MonthlyRow[]): MonthlyRow[] => {
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return Array.from(
    { length: 12 },
    (_, index) => byMonth.get(index + 1) ?? { month: index + 1, revenue: 0, orders: 0 },
  );
};

const percentOf = (count: number, total: number): number => (total > 0 ? Math.round((count / total) * 1000) / 10 : 0);

export const toStatusStats = (rows: CountRow<ORDER_STATUS>[]): OverviewStatusStatDto[] => {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({
      status: row.key,
      label: ORDER_STATUS_LABELS[row.key] ?? row.key,
      count: row.count,
      percent: percentOf(row.count, total),
    }));
};

/** SEPAY và BANK_TRANSFER (đơn lịch sử) cùng tên "Chuyển khoản" trong dữ liệu chatbot; trên biểu đồ tách cho rõ. */
const methodLabel = (method: PAYMENT_METHOD): string =>
  method === PAYMENT_METHOD.SEPAY ? 'Chuyển khoản (SePay)' : (PAYMENT_METHOD_LABELS[method] ?? method);

export const toMethodStats = (rows: CountRow<PAYMENT_METHOD>[]): OverviewStatusStatDto[] => {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({
      method: row.key,
      label: methodLabel(row.key),
      count: row.count,
      percent: percentOf(row.count, total),
    }));
};

/** Giá trị đơn trung bình = doanh thu chia số đơn CÓ doanh thu (backend cũ chia cho mọi đơn). */
export const averageOf = (revenue: number, revenueOrders: number): number =>
  revenueOrders > 0 ? Math.round(revenue / revenueOrders) : 0;
