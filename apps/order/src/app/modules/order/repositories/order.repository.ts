import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { StaffOrderListQueryDto, StaffOrderStatsDto } from '@common/interfaces/gateway/order/order.dto';
import { InstantRange, vnDayRange } from '../../../common/vn-time.util';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { statusGroupOf, VISIBLE_ORDER_STATUSES } from '../utils/order-state.util';

const applyRange = (builder: SelectQueryBuilder<Order>, range: InstantRange): void => {
  if (range.from) builder.andWhere('o.createdAt >= :rangeFrom', { rangeFrom: range.from });
  if (range.to) builder.andWhere('o.createdAt < :rangeTo', { rangeTo: range.to });
};

/** Mọi hàm đọc chỉ thấy đơn ở trạng thái hiển thị được; đơn INITIALIZING và ABORTED là việc nội bộ của saga. */
@Injectable()
export class OrderRepository {
  constructor(@InjectRepository(Order) private readonly repository: Repository<Order>) {}

  private manager(manager?: EntityManager): EntityManager {
    return manager ?? this.repository.manager;
  }

  /** Đơn theo mã, kèm dòng hàng. `includeInternal` chỉ dành cho saga. */
  findByCode(
    orderCode: string,
    options: { withHistory?: boolean; includeInternal?: boolean; manager?: EntityManager } = {},
  ): Promise<Order | null> {
    return this.manager(options.manager).findOne(Order, {
      where: {
        orderCode: orderCode.trim().toUpperCase(),
        ...(options.includeInternal ? {} : { orderStatus: In(VISIBLE_ORDER_STATUSES) }),
      },
      relations: { items: true, ...(options.withHistory ? { statusHistory: true } : {}) },
      order: { items: { id: 'ASC' } },
    });
  }

  findById(id: string, manager?: EntityManager): Promise<Order | null> {
    return this.manager(manager).findOne(Order, {
      where: { id },
      relations: { items: true },
      order: { items: { id: 'ASC' } },
    });
  }

  /**
   * Khoá dòng đơn (SELECT ... FOR UPDATE) để các thao tác đổi trạng thái cùng lúc (khách huỷ, nhân viên xác nhận,
   * webhook báo tiền, tác vụ hết hạn) chạy lần lượt. Sau khi có khoá phải kiểm lại trạng thái.
   */
  lockByCode(orderCode: string, manager: EntityManager): Promise<Order | null> {
    return manager.findOne(Order, {
      where: { orderCode: orderCode.trim().toUpperCase() },
      lock: { mode: 'pessimistic_write' },
    });
  }

  lockById(id: string, manager: EntityManager): Promise<Order | null> {
    return manager.findOne(Order, { where: { id }, lock: { mode: 'pessimistic_write' } });
  }

  /** Đơn của một khách, mới nhất trước. */
  findByCustomer(customerCode: string): Promise<Order[]> {
    return this.repository.find({
      where: { customerCode, orderStatus: In(VISIBLE_ORDER_STATUSES) },
      relations: { items: true },
      order: { createdAt: 'DESC', id: 'DESC', items: { id: 'ASC' } },
    });
  }

  async addHistory(
    orderId: string,
    status: ORDER_STATUS,
    changedBy: string,
    reason: string | null,
    manager: EntityManager,
  ): Promise<void> {
    await manager.insert(OrderStatusHistory, { orderId, status, changedBy, reason });
  }

  /**
   * Một trang đơn cho nhân viên. Lọc và phân trang trên bảng orders trước, rồi mới nạp dòng hàng của các đơn trong trang:
   * join dòng hàng ngay từ đầu thì mỗi dòng hàng là một dòng kết quả và LIMIT cắt sai.
   */
  async findStaffPage(query: StaffOrderListQueryDto): Promise<[Order[], number]> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const builder = this.repository
      .createQueryBuilder('o')
      .where('o.orderStatus IN (:...visible)', { visible: VISIBLE_ORDER_STATUSES });

    if (query.orderStatus) builder.andWhere('o.orderStatus = :orderStatus', { orderStatus: query.orderStatus });
    if (query.paymentMethod)
      builder.andWhere('o.paymentMethod = :paymentMethod', { paymentMethod: query.paymentMethod });
    // Một hoặc nhiều trạng thái ("Chưa thanh toán" = UNPAID + PENDING); BFF cũ gửi một chuỗi.
    const paymentStatuses = [query.paymentStatus ?? []].flat().filter(Boolean);
    if (paymentStatuses.length) builder.andWhere('o.paymentStatus IN (:...paymentStatuses)', { paymentStatuses });
    // "Cần hoàn tiền": đơn đã nhận tiền rồi bị huỷ, hoặc khách chuyển thừa, mà nhân viên chưa ghi nhận đã hoàn.
    if (typeof query.refundRequired === 'boolean')
      builder.andWhere('o.refundRequired = :refundRequired', { refundRequired: query.refundRequired });
    applyRange(builder, vnDayRange(query.dateFrom, query.dateTo));

    const search = query.search
      ?.trim()
      .replace(/^#/, '')
      .replace(/[%_\\]/g, '');
    if (search) {
      builder.andWhere(
        new Brackets((where) => {
          where
            .where('o.orderCode ILIKE :search')
            .orWhere('o.shipFullName ILIKE :search')
            .orWhere('o.shipPhone ILIKE :search')
            .orWhere('o.customerName ILIKE :search')
            .orWhere('o.customerCode ILIKE :search');
        }),
        { search: `%${search}%` },
      );
    }

    const [rows, total] = await builder
      .orderBy('o.createdAt', 'DESC')
      .addOrderBy('o.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    if (rows.length === 0) return [[], total];

    const orders = await this.repository.find({
      where: { id: In(rows.map((row) => row.id)) },
      relations: { items: true },
      order: { items: { id: 'ASC' } },
    });
    const position = new Map(rows.map((row, index) => [row.id, index]));
    orders.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
    return [orders, total];
  }

  /** Số đơn theo nhóm trạng thái trong một khoảng ngày (để ngỏ thì tính mọi đơn). */
  async countByStatusGroup(range: InstantRange = {}): Promise<StaffOrderStatsDto> {
    const builder = this.repository
      .createQueryBuilder('o')
      .select('o.orderStatus', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('o.orderStatus IN (:...visible)', { visible: VISIBLE_ORDER_STATUSES })
      .groupBy('o.orderStatus');
    applyRange(builder, range);
    const rows = await builder.getRawMany<{ status: ORDER_STATUS; count: string }>();

    const stats: StaffOrderStatsDto = {
      total: 0,
      pending: 0,
      processing: 0,
      shipping: 0,
      completed: 0,
      cancelled: 0,
      returned: 0,
    };
    for (const row of rows) {
      const count = Number(row.count);
      const group = statusGroupOf(row.status);
      stats.total += count;
      if (group) stats[group] += count;
    }
    return stats;
  }

  /** Mã đơn ĐÃ GIAO gần nhất của khách có chứa sản phẩm; null nếu chưa có. */
  async findDeliveredOrderCode(customerCode: string, productCode: string): Promise<string | null> {
    const row = await this.repository
      .createQueryBuilder('o')
      .innerJoin('o.items', 'i')
      .select('o.orderCode', 'orderCode')
      .where('o.customerCode = :customerCode', { customerCode })
      .andWhere('o.orderStatus = :status', { status: ORDER_STATUS.DELIVERED })
      .andWhere('i.productCode = :productCode', { productCode })
      .orderBy('o.createdAt', 'DESC')
      .limit(1)
      .getRawOne<{ orderCode: string }>();
    return row?.orderCode ?? null;
  }
}
