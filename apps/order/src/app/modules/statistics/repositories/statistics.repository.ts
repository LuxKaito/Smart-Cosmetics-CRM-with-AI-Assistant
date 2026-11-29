import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { TopSellingProductDto } from '@common/interfaces/gateway/statistics/statistics.dto';
import { InstantRange, VN_TIME_ZONE } from '../../../common/vn-time.util';
import { VISIBLE_ORDER_STATUSES } from '../../order/utils/order-state.util';
import { CountRow, DailyRow, MonthlyRow, toTopProduct, TopProductRow } from '../utils/statistics.util';

/**
 * Đơn có doanh thu (mục 6.10 của thiết kế): không huỷ, không trả hàng, và đã thanh toán hoặc đang giao, đã giao.
 * Trạng thái nội bộ của saga (INITIALIZING, ABORTED) không bao giờ được tính.
 */
const REVENUE_PREDICATE = `o.order_status IN (:...visible)
  AND o.order_status NOT IN ('${ORDER_STATUS.CANCELLED}', '${ORDER_STATUS.RETURNED}')
  AND (o.payment_status = '${PAYMENT_STATUS.PAID}' OR o.order_status IN ('${ORDER_STATUS.SHIPPING}', '${ORDER_STATUS.DELIVERED}'))`;

const VN_DAY = `to_char(o.created_at AT TIME ZONE '${VN_TIME_ZONE}', 'YYYY-MM-DD')`;

/** Thống kê tính thẳng trên orders và order_items bằng truy vấn tổng hợp (mục 7.5: không cần bảng riêng). */
@Injectable()
export class StatisticsRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private params(range: Required<InstantRange>) {
    return { visible: VISIBLE_ORDER_STATUSES, rangeFrom: range.from, rangeTo: range.to };
  }

  private base(range: Required<InstantRange>) {
    return this.dataSource
      .createQueryBuilder()
      .from('orders', 'o')
      .where('o.order_status IN (:...visible)')
      .andWhere('o.created_at >= :rangeFrom AND o.created_at < :rangeTo')
      .setParameters(this.params(range));
  }

  async totals(
    range: Required<InstantRange>,
  ): Promise<{ totalOrders: number; revenue: number; revenueOrders: number }> {
    const row = await this.base(range)
      .select('COUNT(*)', 'total_orders')
      .addSelect(`COALESCE(SUM(o.total_amount) FILTER (WHERE ${REVENUE_PREDICATE}), 0)`, 'revenue')
      .addSelect(`COUNT(*) FILTER (WHERE ${REVENUE_PREDICATE})`, 'revenue_orders')
      .getRawOne<{ total_orders: string; revenue: string; revenue_orders: string }>();
    return {
      totalOrders: Number(row?.total_orders ?? 0),
      revenue: Number(row?.revenue ?? 0),
      revenueOrders: Number(row?.revenue_orders ?? 0),
    };
  }

  async daily(range: Required<InstantRange>): Promise<DailyRow[]> {
    const rows = await this.base(range)
      .select(VN_DAY, 'day')
      .addSelect('COUNT(*)', 'orders')
      .addSelect(`COALESCE(SUM(o.total_amount) FILTER (WHERE ${REVENUE_PREDICATE}), 0)`, 'revenue')
      .groupBy('day')
      .getRawMany<{ day: string; orders: string; revenue: string }>();
    return rows.map((row) => ({ day: row.day, orders: Number(row.orders), revenue: Number(row.revenue) }));
  }

  async byStatus(range: Required<InstantRange>): Promise<CountRow<ORDER_STATUS>[]> {
    const rows = await this.base(range)
      .select('o.order_status', 'key')
      .addSelect('COUNT(*)', 'count')
      .groupBy('o.order_status')
      .orderBy('count', 'DESC')
      .getRawMany<{ key: ORDER_STATUS; count: string }>();
    return rows.map((row) => ({ key: row.key, count: Number(row.count) }));
  }

  async byMethod(range: Required<InstantRange>): Promise<CountRow<PAYMENT_METHOD>[]> {
    const rows = await this.base(range)
      .select('o.payment_method', 'key')
      .addSelect('COUNT(*)', 'count')
      .groupBy('o.payment_method')
      .orderBy('count', 'DESC')
      .getRawMany<{ key: PAYMENT_METHOD; count: string }>();
    return rows.map((row) => ({ key: row.key, count: Number(row.count) }));
  }

  /**
   * Bán chạy theo PHÂN LOẠI (mỗi dòng một cặp mã sản phẩm + phân loại; dòng đơn cũ chưa ghi phân loại gộp thành một dòng
   * variant_id null) theo số lượng trong các đơn có doanh thu; tên, tên phân loại và ảnh lấy từ ảnh chụp gần nhất.
   */
  async topProducts(
    range: Required<InstantRange>,
    limit: number,
  ): Promise<{ products: TopSellingProductDto[]; soldProducts: number }> {
    const rows = await this.base(range)
      .innerJoin('order_items', 'i', 'i.order_id = o.id')
      .andWhere(REVENUE_PREDICATE)
      .select('i.product_code', 'product_code')
      .addSelect('i.variant_id', 'variant_id')
      .addSelect('(ARRAY_AGG(i.variant_title ORDER BY i.id DESC))[1]', 'variant_title')
      .addSelect('SUM(i.quantity)', 'units')
      .addSelect('SUM(i.line_total)', 'revenue')
      .addSelect('(ARRAY_AGG(i.name_snapshot ORDER BY i.id DESC))[1]', 'name')
      .addSelect('(ARRAY_AGG(i.image_snapshot ORDER BY i.id DESC))[1]', 'image')
      .groupBy('i.product_code')
      .addGroupBy('i.variant_id')
      .orderBy('units', 'DESC')
      .addOrderBy('revenue', 'DESC')
      .getRawMany<TopProductRow>();
    return {
      soldProducts: rows.reduce((sum, row) => sum + Number(row.units), 0),
      products: rows.slice(0, limit).map(toTopProduct),
    };
  }

  /**
   * Khách có đơn trong khoảng ngày, và trong số đó bao nhiêu khách đã có từ hai đơn trở lên tính tới cuối khoảng
   * (khách quay lại theo đơn hàng, không theo lượt đăng nhập như backend cũ).
   */
  async customers(range: Required<InstantRange>): Promise<{ ordering: number; returning: number }> {
    const [row] = (await this.dataSource.query(
      `WITH ordering AS (
         SELECT DISTINCT customer_code FROM orders
         WHERE order_status = ANY($1) AND created_at >= $2 AND created_at < $3
       )
       SELECT
         (SELECT COUNT(*) FROM ordering) AS ordering,
         (SELECT COUNT(*) FROM ordering c
           WHERE (SELECT COUNT(*) FROM orders o WHERE o.customer_code = c.customer_code
                  AND o.order_status = ANY($1) AND o.created_at < $3) >= 2) AS returning`,
      [VISIBLE_ORDER_STATUSES, range.from, range.to],
    )) as Array<{ ordering: string; returning: string }>;
    return { ordering: Number(row?.ordering ?? 0), returning: Number(row?.returning ?? 0) };
  }

  async monthly(range: Required<InstantRange>): Promise<MonthlyRow[]> {
    const rows = await this.base(range)
      .select(`EXTRACT(MONTH FROM o.created_at AT TIME ZONE '${VN_TIME_ZONE}')::int`, 'month')
      .addSelect('COUNT(*)', 'orders')
      .addSelect(`COALESCE(SUM(o.total_amount) FILTER (WHERE ${REVENUE_PREDICATE}), 0)`, 'revenue')
      .groupBy('month')
      .getRawMany<{ month: number; orders: string; revenue: string }>();
    return rows.map((row) => ({ month: Number(row.month), orders: Number(row.orders), revenue: Number(row.revenue) }));
  }
}
