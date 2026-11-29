import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Repository } from 'typeorm';
import { AdminVoucherListQueryDto, VoucherStatsDto } from '@common/interfaces/gateway/voucher/voucher.dto';
import { CustomerVoucher } from '../entities/customer-voucher.entity';
import { VoucherRedemption } from '../entities/voucher-redemption.entity';
import { Voucher } from '../entities/voucher.entity';
import { VoucherPatch } from '../utils/voucher.util';

/** Các cột quản trị viên được sắp xếp theo (tên trường API -> thuộc tính entity). */
const SORTABLE: Record<string, keyof Voucher> = {
  createdAt: 'createdAt',
  startDate: 'startDate',
  endDate: 'endDate',
  code: 'code',
  usedCount: 'usedCount',
};

@Injectable()
export class VoucherRepository {
  constructor(@InjectRepository(Voucher) private readonly repository: Repository<Voucher>) {}

  private manager(manager?: EntityManager): EntityManager {
    return manager ?? this.repository.manager;
  }

  findByCode(code: string, manager?: EntityManager): Promise<Voucher | null> {
    return this.manager(manager).findOne(Voucher, { where: { code: code.trim().toUpperCase() } });
  }

  findById(id: string, manager?: EntityManager): Promise<Voucher | null> {
    // Khoá chính là bigint; chuỗi không phải số sẽ làm PostgreSQL báo lỗi cú pháp thay vì "không tìm thấy".
    if (!/^\d{1,18}$/.test(id)) return Promise.resolve(null);
    return this.manager(manager).findOne(Voucher, { where: { id } });
  }

  /** Voucher đang chạy: đang kích hoạt, trong thời gian hiệu lực, còn lượt. Sắp hết hạn xếp trước. */
  findPublic(now: Date, limit: number): Promise<Voucher[]> {
    return this.repository
      .createQueryBuilder('v')
      .where('v.isActive = true')
      .andWhere('v.startDate <= :now AND v.endDate >= :now', { now })
      .andWhere('(v.usageLimit = 0 OR v.usedCount < v.usageLimit)')
      .orderBy('v.endDate', 'ASC')
      .addOrderBy('v.id', 'ASC')
      .limit(limit)
      .getMany();
  }

  /** Ví voucher của một khách, voucher lưu sau xếp trước. */
  async findWallet(customerCode: string): Promise<Voucher[]> {
    const saved = await this.repository.manager.find(CustomerVoucher, {
      where: { customerCode },
      relations: { voucher: true },
      order: { savedAt: 'DESC', id: 'DESC' },
    });
    return saved.map((entry) => entry.voucher);
  }

  async isSaved(customerCode: string, voucherId: string): Promise<boolean> {
    return (await this.repository.manager.countBy(CustomerVoucher, { customerCode, voucherId })) > 0;
  }

  /** Lưu vào ví; lưu lại lần hai không sinh dòng mới nhờ ràng buộc duy nhất (customer_code, voucher_id). */
  async saveToWallet(customerCode: string, voucherId: string): Promise<void> {
    await this.repository.manager
      .createQueryBuilder()
      .insert()
      .into(CustomerVoucher)
      .values({ customerCode, voucherId })
      .orIgnore()
      .execute();
  }

  /** Số lượt một khách đang dùng của từng voucher (không tính lượt đã trả lại do huỷ đơn). */
  async countUsageByCustomer(
    customerCode: string,
    voucherIds: string[],
    manager?: EntityManager,
  ): Promise<Map<string, number>> {
    if (voucherIds.length === 0) return new Map();
    const rows = await this.manager(manager)
      .createQueryBuilder(VoucherRedemption, 'r')
      .select('r.voucherId', 'voucherId')
      .addSelect('COUNT(*)', 'used')
      .where({ customerCode, voucherId: In(voucherIds), releasedAt: IsNull() })
      .groupBy('r.voucherId')
      .getRawMany<{ voucherId: string; used: string }>();
    return new Map(rows.map((row) => [String(row.voucherId), Number(row.used)]));
  }

  /**
   * Tăng lượt dùng bằng MỘT câu lệnh có điều kiện, nên hai đơn cùng lúc không vượt được hạn mức.
   * @returns false khi voucher đã hết lượt
   */
  async incrementUsage(voucherId: string, manager: EntityManager): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(Voucher)
      .set({ usedCount: () => 'used_count + 1' })
      .where('id = :voucherId AND (usage_limit = 0 OR used_count < usage_limit)', { voucherId })
      .execute();
    return (result.affected ?? 0) > 0;
  }

  async decrementUsage(voucherId: string, manager: EntityManager): Promise<void> {
    await manager
      .createQueryBuilder()
      .update(Voucher)
      .set({ usedCount: () => 'GREATEST(used_count - 1, 0)' })
      .where('id = :voucherId', { voucherId })
      .execute();
  }

  /**
   * Khoá dòng ví của khách cho voucher này. Hai đơn đặt cùng lúc của cùng một khách với cùng một voucher sẽ chạy
   * lần lượt, nên việc đếm "khách đã dùng mấy lần" không bị vượt hạn mức mỗi khách.
   * @returns false khi voucher không (còn) nằm trong ví
   */
  async lockWalletEntry(customerCode: string, voucherId: string, manager: EntityManager): Promise<boolean> {
    const entry = await manager.findOne(CustomerVoucher, {
      where: { customerCode, voucherId },
      lock: { mode: 'pessimistic_write' },
    });
    return entry !== null;
  }

  async addRedemption(
    redemption: Pick<VoucherRedemption, 'voucherId' | 'orderId' | 'customerCode' | 'discountAmount'>,
    manager: EntityManager,
  ): Promise<void> {
    await manager.insert(VoucherRedemption, redemption);
  }

  /**
   * Trả lượt dùng voucher của một đơn bị huỷ hoặc bị hoàn tác. Điều kiện `released_at IS NULL` làm cho lời gọi lặp
   * không trả hai lần.
   */
  async releaseRedemption(orderId: string, manager: EntityManager): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .update(VoucherRedemption)
      .set({ releasedAt: () => 'now()' })
      .where('order_id = :orderId AND released_at IS NULL', { orderId })
      .returning('voucher_id')
      .execute();

    const released = (result.raw as Array<{ voucher_id: string }> | undefined) ?? [];
    for (const row of released) await this.decrementUsage(String(row.voucher_id), manager);
    return released.length > 0;
  }

  async findAdminPage(query: AdminVoucherListQueryDto): Promise<[Voucher[], number]> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const builder = this.repository.createQueryBuilder('v');

    if (query.search?.trim()) {
      const term = `%${query.search.trim().replace(/[%_\\]/g, '')}%`;
      builder.andWhere('(v.code ILIKE :term OR v.name ILIKE :term)', { term });
    }
    if (query.discountType) builder.andWhere('v.discountType = :discountType', { discountType: query.discountType });
    if (query.isActive !== undefined) builder.andWhere('v.isActive = :isActive', { isActive: query.isActive });

    const descending = query.sort?.startsWith('-') ?? true;
    const field = SORTABLE[(query.sort ?? '').replace(/^-/, '')] ?? 'createdAt';

    return builder
      .orderBy(`v.${field}`, descending ? 'DESC' : 'ASC')
      .addOrderBy('v.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
  }

  /** Số liệu đầu trang quản trị voucher, tính trên toàn bộ voucher (không theo bộ lọc). */
  async getStats(now: Date): Promise<VoucherStatsDto> {
    const row = await this.repository
      .createQueryBuilder('v')
      .select('COUNT(*)', 'total')
      .addSelect('COUNT(*) FILTER (WHERE v.is_active AND v.start_date <= :now AND v.end_date >= :now)', 'active')
      .addSelect('COUNT(*) FILTER (WHERE NOT v.is_active)', 'inactive')
      .addSelect('COUNT(*) FILTER (WHERE v.end_date < :now)', 'expired')
      // "Sắp hết lượt": có giới hạn, chưa hết, và còn không quá 10% số lượt.
      .addSelect(
        'COUNT(*) FILTER (WHERE v.usage_limit > 0 AND v.used_count < v.usage_limit AND (v.usage_limit - v.used_count) * 10 <= v.usage_limit)',
        'lowUsageLeft',
      )
      .setParameter('now', now)
      .getRawOne<Record<keyof VoucherStatsDto, string>>();

    return {
      total: Number(row?.total ?? 0),
      active: Number(row?.active ?? 0),
      inactive: Number(row?.inactive ?? 0),
      expired: Number(row?.expired ?? 0),
      lowUsageLeft: Number(row?.lowUsageLeft ?? 0),
    };
  }

  /** Chỉ dùng cho voucher MỚI. Sửa voucher đã có dùng `update` để không ghi đè `used_count`. */
  save(voucher: Voucher): Promise<Voucher> {
    return this.repository.save(voucher);
  }

  /**
   * `UPDATE vouchers SET <các cột trong patch> WHERE id = ...`. Kiểu `VoucherPatch` không có `usedCount`: số lượt dùng
   * chỉ đổi qua `incrementUsage` / `decrementUsage` trong transaction của đơn hàng. `patch` không được rỗng.
   */
  async update(id: string, patch: VoucherPatch): Promise<void> {
    await this.repository.update(id, patch);
  }

  create(values: Partial<Voucher>): Voucher {
    return this.repository.create(values);
  }
}
