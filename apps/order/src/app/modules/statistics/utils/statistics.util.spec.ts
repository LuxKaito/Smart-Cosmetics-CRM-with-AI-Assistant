import { ORDER_STATUS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import {
  averageOf,
  fillDailySeries,
  fillMonthlySeries,
  toMethodStats,
  toStatusStats,
  toTopProduct,
} from './statistics.util';

describe('toTopProduct', () => {
  it('mỗi dòng một (sản phẩm, phân loại); dòng đơn cũ chưa ghi phân loại: variantId, variantTitle null', () => {
    expect(
      toTopProduct({
        product_code: 'SP002126',
        variant_id: '15132',
        variant_title: '50ml',
        units: '7',
        revenue: '2478000',
        name: 'Sữa chống nắng',
        image: null,
      }),
    ).toEqual({
      productId: 'SP002126',
      variantId: '15132',
      variantTitle: '50ml',
      name: 'Sữa chống nắng',
      image: null,
      unitsSold: 7,
      revenue: 2478000,
    });
    expect(
      toTopProduct({
        product_code: 'SP1',
        variant_id: null,
        variant_title: null,
        units: '1',
        revenue: '1',
        name: 'A',
        image: 'a',
      }),
    ).toMatchObject({ variantId: null, variantTitle: null });
  });
});

describe('fillDailySeries', () => {
  it('đủ mọi ngày trong khoảng, ngày không có đơn là 0, nhãn dd/MM', () => {
    const series = fillDailySeries('2026-11-29', '2026-12-02', [
      { day: '2026-11-30', revenue: 500_000, orders: 2 },
      { day: '2026-12-02', revenue: 0, orders: 1 },
    ]);
    expect(series).toEqual([
      { date: '29/11', revenue: 0, orders: 0 },
      { date: '30/11', revenue: 500_000, orders: 2 },
      { date: '01/12', revenue: 0, orders: 0 },
      { date: '02/12', revenue: 0, orders: 1 },
    ]);
  });

  it('khoảng một ngày', () => {
    expect(fillDailySeries('2026-11-26', '2026-11-26', [])).toEqual([{ date: '26/11', revenue: 0, orders: 0 }]);
  });
});

describe('fillMonthlySeries', () => {
  it('đủ 12 tháng', () => {
    const series = fillMonthlySeries([{ month: 3, revenue: 100, orders: 1 }]);
    expect(series).toHaveLength(12);
    expect(series[2]).toEqual({ month: 3, revenue: 100, orders: 1 });
    expect(series[0]).toEqual({ month: 1, revenue: 0, orders: 0 });
  });
});

describe('toStatusStats', () => {
  it('nhãn tiếng Việt, phần trăm một chữ số thập phân, bỏ trạng thái không có đơn', () => {
    const stats = toStatusStats([
      { key: ORDER_STATUS.DELIVERED, count: 2 },
      { key: ORDER_STATUS.CANCELLED, count: 1 },
    ]);
    expect(stats).toEqual([
      { status: ORDER_STATUS.DELIVERED, label: 'Hoàn thành', count: 2, percent: 66.7 },
      { status: ORDER_STATUS.CANCELLED, label: 'Đã hủy', count: 1, percent: 33.3 },
    ]);
  });

  it('không có đơn nào: danh sách rỗng', () => {
    expect(toStatusStats([])).toEqual([]);
  });
});

describe('toMethodStats', () => {
  it('nhãn theo PAYMENT_METHOD_LABELS; SEPAY hiện là "Chuyển khoản (SePay)" để khác đơn lịch sử', () => {
    const stats = toMethodStats([
      { key: PAYMENT_METHOD.COD, count: 3 },
      { key: PAYMENT_METHOD.SEPAY, count: 1 },
    ]);
    expect(stats).toEqual([
      { method: PAYMENT_METHOD.COD, label: 'COD', count: 3, percent: 75 },
      { method: PAYMENT_METHOD.SEPAY, label: 'Chuyển khoản (SePay)', count: 1, percent: 25 },
    ]);
  });
});

describe('averageOf', () => {
  it('doanh thu chia số đơn có doanh thu, làm tròn đồng; không có đơn thì 0', () => {
    expect(averageOf(1_000_000, 3)).toBe(333_333);
    expect(averageOf(0, 0)).toBe(0);
  });
});
