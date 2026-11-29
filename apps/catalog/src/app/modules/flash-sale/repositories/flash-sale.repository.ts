import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, EntityManager, FindOptionsWhere, In, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { FlashSaleStatus } from '@common/interfaces/gateway/product/product.dto';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { FlashSale } from '../entities/flash-sale.entity';
import { FlashEntry, FlashSaleTotals, toFlashEntry } from '../mappers/flash-sale.mapper';

/** Điều kiện SQL của từng trạng thái suy ra, cùng luật với `flashSaleStatus`. */
const statusWhere = (status: FlashSaleStatus, now: Date): FindOptionsWhere<FlashSale> => {
  switch (status) {
    case 'STOPPED':
      return { isActive: false };
    case 'UPCOMING':
      return { isActive: true, startsAt: MoreThan(now) };
    case 'ACTIVE':
      return { isActive: true, startsAt: LessThanOrEqual(now), endsAt: MoreThan(now) };
    case 'ENDED':
      return { isActive: true, endsAt: LessThanOrEqual(now) };
  }
};

@Injectable()
export class FlashSaleRepository {
  constructor(
    @InjectRepository(FlashSale) private readonly sales: Repository<FlashSale>,
    @InjectRepository(FlashSaleItem) private readonly items: Repository<FlashSaleItem>,
  ) {}

  /** Mọi dòng của các đợt chưa dừng và chưa kết thúc (gồm cả đợt sắp diễn ra), cho bộ nhớ đệm. */
  async findOpenEntries(now: Date): Promise<FlashEntry[]> {
    const sales = await this.sales.find({
      where: { isActive: true, endsAt: MoreThan(now) },
      relations: { items: true },
    });
    return sales.flatMap((sale) => (sale.items ?? []).map((item) => toFlashEntry(item, sale)));
  }

  findByCode(code: string, manager?: EntityManager): Promise<FlashSale | null> {
    const repository = manager ? manager.getRepository(FlashSale) : this.sales;
    return repository.findOne({ where: { code: code.trim().toUpperCase() }, relations: { items: true } });
  }

  /** Một trang đợt, mới bắt đầu sau đứng trước. */
  findPage(
    status: FlashSaleStatus | undefined,
    now: Date,
    page: number,
    limit: number,
  ): Promise<[FlashSale[], number]> {
    return this.sales.findAndCount({
      where: status ? statusWhere(status, now) : {},
      order: { startsAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
  }

  /** Số dòng, tổng suất, tổng đã bán của từng đợt. */
  async totalsOf(saleIds: string[]): Promise<Map<string, FlashSaleTotals>> {
    if (saleIds.length === 0) return new Map();
    const rows = await this.items
      .createQueryBuilder('i')
      .select('i.flashSaleId', 'saleId')
      .addSelect('count(*)::int', 'itemCount')
      .addSelect('coalesce(sum(i.quota), 0)::int', 'totalQuota')
      .addSelect('coalesce(sum(i.sold), 0)::int', 'totalSold')
      .where({ flashSaleId: In(saleIds) })
      .groupBy('i.flashSaleId')
      .getRawMany<{ saleId: string; itemCount: number; totalQuota: number; totalSold: number }>();
    return new Map(
      rows.map((row) => [
        String(row.saleId),
        { itemCount: Number(row.itemCount), totalQuota: Number(row.totalQuota), totalSold: Number(row.totalSold) },
      ]),
    );
  }

  /** Đợt đang chạy kết thúc sớm nhất. */
  findActiveEndingFirst(now: Date): Promise<FlashSale | null> {
    return this.sales.findOne({
      where: statusWhere('ACTIVE', now),
      order: { endsAt: 'ASC', id: 'ASC' },
      relations: { items: true },
    });
  }

  /** Đợt sắp diễn ra bắt đầu sớm nhất, trước mốc `until`. */
  findUpcomingStartingFirst(now: Date, until: Date): Promise<FlashSale | null> {
    return this.sales.findOne({
      where: { isActive: true, startsAt: And(MoreThan(now), LessThanOrEqual(until)) },
      order: { startsAt: 'ASC', id: 'ASC' },
      relations: { items: true },
    });
  }

  /**
   * Một sản phẩm trong `productIds` đã thuộc đợt KHÁC chưa dừng có khung giờ chồng lên [startsAt, endsAt) (quy tắc 2).
   * Đợt đã dừng không tính: "dừng rồi tạo đợt mới" (quy tắc 7) phải làm được.
   */
  async findOverlap(
    manager: EntityManager,
    productIds: string[],
    startsAt: Date,
    endsAt: Date,
    excludeSaleId: string | null,
  ): Promise<{ productId: string; saleCode: string } | null> {
    if (productIds.length === 0) return null;
    const rows: { product_id: string; code: string }[] = await manager.query(
      `SELECT i.product_id, s.code
         FROM flash_sale_items i
         JOIN flash_sales s ON s.id = i.flash_sale_id
        WHERE s.is_active
          AND i.product_id = ANY($1::bigint[])
          AND s.starts_at < $3
          AND s.ends_at > $2
          AND ($4::bigint IS NULL OR s.id <> $4::bigint)
        ORDER BY s.starts_at ASC, s.id ASC
        LIMIT 1`,
      [productIds, startsAt, endsAt, excludeSaleId],
    );
    return rows[0] ? { productId: String(rows[0].product_id), saleCode: rows[0].code } : null;
  }

  /** Mã đợt đã có với một tiền tố (FS-20261129-), để cấp mã kế tiếp. */
  async codesWithPrefix(manager: EntityManager, prefix: string): Promise<string[]> {
    const rows: { code: string }[] = await manager.query('SELECT code FROM flash_sales WHERE code LIKE $1', [
      `${prefix}%`,
    ]);
    return rows.map((row) => row.code);
  }
}
