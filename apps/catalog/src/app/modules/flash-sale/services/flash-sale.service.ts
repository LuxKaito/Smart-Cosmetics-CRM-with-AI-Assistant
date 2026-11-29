import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  AdminFlashSaleDeleteResponseDto,
  AdminFlashSaleDetailDto,
  AdminFlashSaleListQueryDto,
  AdminFlashSaleListResponseDto,
  FlashSaleCurrentResponseDto,
  FlashSalePayloadDto,
  FlashSaleProductDto,
} from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { FLASH_SALE_STATUSES, FlashSaleStatus } from '@common/interfaces/gateway/product/product.dto';
import { FlashSaleAdminUpdateTcpRequest } from '@common/interfaces/tcp/flash-sale';
import { rpcError } from '@common/utils/rpc.util';
import { Product } from '../../product/entities/product.entity';
import { toProductResponse, withoutVariants } from '../../product/mappers/product.mapper';
import { ProductRepository } from '../../product/repositories/product.repository';
import { CategoryService } from '../../product/services/category.service';
import { FlashSaleItem } from '../entities/flash-sale-item.entity';
import { FlashSale } from '../entities/flash-sale.entity';
import { applyFlashSale, toAdminDetail, toAdminSummary, toFlashEntry, toFlashInfo } from '../mappers/flash-sale.mapper';
import { FlashSaleRepository } from '../repositories/flash-sale.repository';
import {
  defaultVariantOf,
  sellableStock,
  sortVariants,
  variantPricing,
} from '../../product/utils/product-variant.util';
import {
  checkProducts,
  ExistingFlashItem,
  flashSaleCodePrefix,
  FlashSaleItemInput,
  FlashSaleProductRef,
  flashSaleStatus,
  FlashSaleVariantRef,
  nextFlashSaleCode,
  normalizeItems,
  parseWindow,
  planItemChanges,
  resolveFlashVariant,
} from '../utils/flash-sale.util';
import { FlashSaleCacheService } from './flash-sale-cache.service';

/** Đợt sắp diễn ra được giới thiệu ở trang chủ khi bắt đầu trong vòng 7 ngày tới. */
const UPCOMING_LOOKAHEAD_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_ADMIN_PAGE_SIZE = 10;
const MAX_ADMIN_PAGE_SIZE = 100;
const NAME_MAX_LENGTH = 160;
/**
 * Khoá mức transaction cho mọi lần ghi đợt flash sale: kiểm "không chồng giờ" rồi mới ghi, nên hai quản trị cùng lưu
 * hai đợt chứa cùng một sản phẩm không lọt qua được cả hai; cấp mã FS-…-NN cũng không trùng.
 */
const FLASH_SALE_WRITE_LOCK = 'catalog:flash-sale:write';

/**
 * Khoá chia sẻ các biến thể của những sản phẩm vừa khoá, theo thứ tự id: cùng thứ tự với lúc giữ hàng (sản phẩm, rồi
 * biến thể, rồi dòng flash), nên giá và tồn kho biến thể đọc ở đây không đổi cho tới khi lưu xong.
 */
export const LOCK_FLASH_VARIANTS_SQL = `SELECT id, product_id, title, sale_price, stock_quantity, is_sellable
   FROM product_variants
  WHERE product_id = ANY($1::bigint[])
  ORDER BY id
  FOR SHARE`;

interface LockedVariantRow {
  id: string;
  product_id: string;
  title: string;
  sale_price: number | null;
  stock_quantity: number;
  is_sellable?: boolean;
}

/** Sản phẩm đã khoá kèm biến thể (giá biến thể không có giá riêng = giá sản phẩm). */
type LockedProduct = FlashSaleProductRef & { variants: FlashSaleVariantRef[] };

const normalizeName = (name: unknown): string => {
  const value = typeof name === 'string' ? name.trim() : '';
  if (!value || value.length > NAME_MAX_LENGTH) {
    throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'name', max: NAME_MAX_LENGTH });
  }
  return value;
};

/**
 * Flash sale (kế hoạch flash sale): API công khai "đợt hiện tại" và quản trị đợt. Mọi lần ghi xong đều nạp lại bộ nhớ
 * đệm, để danh sách sản phẩm và giá order đọc đổi ngay.
 */
@Injectable()
export class FlashSaleService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly flashSaleRepository: FlashSaleRepository,
    private readonly flashSaleCache: FlashSaleCacheService,
    private readonly productRepository: ProductRepository,
    private readonly categoryService: CategoryService,
  ) {}

  // ---------- Công khai ----------

  /**
   * Đợt ACTIVE kết thúc sớm nhất; không có thì đợt UPCOMING gần nhất trong 7 ngày; không có thì null. Đọc thẳng
   * database (không qua bộ nhớ đệm) để thanh "Đã bán x/y" đúng số hiện tại.
   *
   * Sản phẩm theo `sort_order`, gồm cả dòng hết suất. Bỏ sản phẩm đã ẩn và dòng có giá flash không còn thấp hơn giá
   * thường (quy tắc 8: dòng đó không còn là flash sale).
   */
  async getCurrent(): Promise<FlashSaleCurrentResponseDto> {
    const now = new Date();
    const sale =
      (await this.flashSaleRepository.findActiveEndingFirst(now)) ??
      (await this.flashSaleRepository.findUpcomingStartingFirst(now, new Date(now.getTime() + UPCOMING_LOOKAHEAD_MS)));
    if (!sale) return { server_time: now.toISOString(), flash_sale: null };

    const status = flashSaleStatus(sale, now);
    const items = [...(sale.items ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || Number(a.id) - Number(b.id));
    const [products, index] = await Promise.all([
      items.length > 0
        ? this.productRepository.findByIds(items.map((item) => String(item.productId)))
        : ([] as Product[]),
      this.categoryService.getIndex(),
    ]);
    const byId = new Map(products.map((product) => [String(product.id), product]));

    const rows = items.flatMap((item): FlashSaleProductDto[] => {
      const product = byId.get(String(item.productId));
      if (!product || !product.isActive) return [];
      // Giá thường để so là giá của biến thể được gắn suất (dòng cũ chưa gắn: biến thể mặc định).
      const variants = sortVariants(product.variants);
      const variant = item.variantId
        ? variants.find((candidate) => String(candidate.id) === String(item.variantId))
        : defaultVariantOf(variants);
      if (variants.length > 0 && !variant) return [];
      const regularPrice = variant ? variantPricing(variant, product).salePrice : product.salePrice;
      if (item.flashPrice >= regularPrice) return [];

      const entry = toFlashEntry(item, sale);
      const response = toProductResponse(
        product,
        index.chainOf(product.categoryId),
        index.slugChainOf(product.categoryId),
      );
      // Đợt sắp diễn ra: gắn thông tin flash (để hiện "Sắp mở bán") nhưng giá vẫn là giá thường.
      const withFlash =
        status === 'ACTIVE'
          ? applyFlashSale(response, entry, now)
          : {
              ...response,
              flash_sale: toFlashInfo(
                entry,
                regularPrice,
                now,
                variant ? { variant_id: String(variant.id), variant_title: variant.title } : null,
                variant ? sellableStock({ ...variant, salePrice: regularPrice }) : undefined,
              ),
            };
      return [withoutVariants(withFlash)];
    });

    return {
      server_time: now.toISOString(),
      flash_sale: {
        code: sale.code,
        name: sale.name,
        status,
        starts_at: sale.startsAt.toISOString(),
        ends_at: sale.endsAt.toISOString(),
        items: rows,
      },
    };
  }

  // ---------- Quản trị ----------

  async adminList(query: AdminFlashSaleListQueryDto): Promise<AdminFlashSaleListResponseDto> {
    const status = query?.status;
    if (status !== undefined && !(FLASH_SALE_STATUSES as readonly string[]).includes(status)) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'status' });
    }
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(
      MAX_ADMIN_PAGE_SIZE,
      Math.max(1, Math.trunc(Number(query?.limit) || DEFAULT_ADMIN_PAGE_SIZE)),
    );
    const now = new Date();

    const [sales, total] = await this.flashSaleRepository.findPage(
      status as FlashSaleStatus | undefined,
      now,
      page,
      limit,
    );
    const totals = await this.flashSaleRepository.totalsOf(sales.map((sale) => String(sale.id)));
    const empty = { itemCount: 0, totalQuota: 0, totalSold: 0 };

    return {
      items: sales.map((sale) => toAdminSummary(sale, totals.get(String(sale.id)) ?? empty, now)),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    };
  }

  async adminGetOne(code: string): Promise<AdminFlashSaleDetailDto> {
    const sale = await this.flashSaleRepository.findByCode(String(code ?? ''));
    if (!sale) throw rpcError(ERROR_CODE.FLASH_SALE_NOT_FOUND, HttpStatus.NOT_FOUND, { code });
    const items = sale.items ?? [];
    const products =
      items.length > 0 ? await this.productRepository.findByIds(items.map((item) => String(item.productId))) : [];
    return toAdminDetail(sale, items, new Map(products.map((product) => [String(product.id), product])), new Date());
  }

  /** Tạo đợt (quy tắc 1, 2): khung giờ hợp lệ, sản phẩm đang bán, giá flash dưới giá thường, không chồng giờ. */
  async adminCreate(payload: FlashSalePayloadDto): Promise<AdminFlashSaleDetailDto> {
    const now = new Date();
    const name = normalizeName(payload?.name);
    const window = parseWindow(payload?.starts_at, payload?.ends_at, now);
    const items = normalizeItems(payload?.items);

    const code = await this.inTransaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [FLASH_SALE_WRITE_LOCK]);
      const products = await this.lockProducts(
        manager,
        items.map((item) => item.productCode),
        [],
      );
      const resolved = this.withResolvedVariants(items, products.byCode);
      checkProducts(resolved, products.byCode);
      await this.assertNoOverlap(manager, resolved, products.byCode, window, null);

      const prefix = flashSaleCodePrefix(now);
      const saleCode = nextFlashSaleCode(prefix, await this.flashSaleRepository.codesWithPrefix(manager, prefix));
      const sale = await manager.save(
        FlashSale,
        manager.create(FlashSale, { code: saleCode, name, ...window, isActive: true }),
      );
      await manager.insert(
        FlashSaleItem,
        resolved.map((item) => this.newItemRow(sale.id, item, products.byCode)),
      );
      return saleCode;
    });

    await this.flashSaleCache.refresh();
    return this.adminGetOne(code);
  }

  /**
   * Sửa đợt (quy tắc 7) với cùng thân như lúc tạo. Dòng đã có được cập nhật tại chỗ theo sản phẩm (giữ `sold` và khoá
   * chính mà bản ghi giữ hàng trỏ tới); không hạ quota dưới số đã bán, không đổi giá flash khi đợt đang chạy, không bỏ
   * dòng đã bán suất; đợt đã kết thúc hoặc đã dừng thì không sửa được.
   */
  async adminUpdate(request: FlashSaleAdminUpdateTcpRequest): Promise<AdminFlashSaleDetailDto> {
    const now = new Date();
    const payload = request?.payload;
    const name = normalizeName(payload?.name);
    const window = parseWindow(payload?.starts_at, payload?.ends_at, now);
    const items = normalizeItems(payload?.items);

    const code = await this.inTransaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [FLASH_SALE_WRITE_LOCK]);
      const sale = await this.flashSaleRepository.findByCode(String(request?.code ?? ''), manager);
      if (!sale) throw rpcError(ERROR_CODE.FLASH_SALE_NOT_FOUND, HttpStatus.NOT_FOUND, { code: request?.code });

      // Khoá sản phẩm TRƯỚC dòng flash, cùng thứ tự với lúc giữ hàng (sản phẩm rồi tới flash_sale_items).
      const products = await this.lockProducts(
        manager,
        items.map((item) => item.productCode),
        (sale.items ?? []).map((item) => String(item.productId)),
      );
      const lockedItems = await manager.find(FlashSaleItem, {
        where: { flashSaleId: sale.id },
        lock: { mode: 'pessimistic_write' },
      });
      const existing: ExistingFlashItem[] = lockedItems.map((item) => {
        const product = products.byId.get(String(item.productId));
        return {
          id: String(item.id),
          productId: String(item.productId),
          productCode: product?.code ?? '',
          // Dòng cũ chưa gắn biến thể thuộc biến thể mặc định.
          variantId: item.variantId
            ? String(item.variantId)
            : product
              ? (defaultVariantOf(product.variants)?.id ?? null)
              : null,
          flashPrice: item.flashPrice,
          quota: item.quota,
          sold: item.sold,
        };
      });
      const existingByCode = new Map(existing.map((item) => [item.productCode, item]));

      const resolved = this.withResolvedVariants(items, products.byCode);
      const plan = planItemChanges(flashSaleStatus(sale, now), existing, resolved);
      checkProducts(
        resolved,
        products.byCode,
        (item) => existingByCode.get(item.productCode)?.flashPrice !== item.flashPrice,
        {
          // Chỉ kiểm tồn kho cho dòng mới hoặc dòng tăng suất: đợt đang chạy mà kho giảm (bán kênh khác) thì sửa tên,
          // giờ kết thúc vẫn được; phần suất vượt kho tự hết khi giữ hàng không đủ.
          checked: (item) => {
            const current = existingByCode.get(item.productCode);
            return !current || item.quota > current.quota || (current.variantId ?? null) !== (item.variantId ?? null);
          },
          soldOf: (item) => existingByCode.get(item.productCode)?.sold ?? 0,
        },
      );
      await this.assertNoOverlap(manager, resolved, products.byCode, window, String(sale.id));

      await manager.update(FlashSale, { id: sale.id }, { name, ...window });
      if (plan.delete.length > 0) {
        await manager.delete(FlashSaleItem, { id: In(plan.delete.map((item) => item.id)) });
      }
      for (const { id, input } of plan.update) {
        // Điều kiện sold <= quota nằm trong câu lệnh, dù dòng đã được khoá ở trên.
        const updated = await manager
          .createQueryBuilder()
          .update(FlashSaleItem)
          .set({
            ...(input.variantId ? { variantId: input.variantId } : {}),
            flashPrice: input.flashPrice,
            quota: input.quota,
            perOrderLimit: input.perOrderLimit,
            sortOrder: input.sortOrder,
          })
          .where('id = :id AND sold <= :quota', { id, quota: input.quota })
          .execute();
        if (updated.affected !== 1) {
          throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, {
            reason: 'QUOTA_BELOW_SOLD',
            productCode: input.productCode,
          });
        }
      }
      if (plan.insert.length > 0) {
        await manager.insert(
          FlashSaleItem,
          plan.insert.map((item) => this.newItemRow(sale.id, item, products.byCode)),
        );
      }
      return sale.code;
    });

    await this.flashSaleCache.refresh();
    return this.adminGetOne(code);
  }

  /** "Dừng ngay": `is_active` = false, sản phẩm về giá thường ngay. Đợt đã kết thúc hoặc đã dừng thì giữ nguyên. */
  async adminStop(code: string): Promise<AdminFlashSaleDetailDto> {
    const sale = await this.flashSaleRepository.findByCode(String(code ?? ''));
    if (!sale) throw rpcError(ERROR_CODE.FLASH_SALE_NOT_FOUND, HttpStatus.NOT_FOUND, { code });

    const status = flashSaleStatus(sale, new Date());
    if (status === 'ACTIVE' || status === 'UPCOMING') {
      await this.dataSource.manager.update(FlashSale, { id: sale.id }, { isActive: false });
      await this.flashSaleCache.refresh();
    }
    return this.adminGetOne(sale.code);
  }

  /** Xoá đợt khi chưa bán suất nào ở mọi dòng (quy tắc 7); đã bán thì dùng "Dừng ngay". */
  async adminDelete(code: string): Promise<AdminFlashSaleDeleteResponseDto> {
    const deletedCode = await this.inTransaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [FLASH_SALE_WRITE_LOCK]);
      const sale = await this.flashSaleRepository.findByCode(String(code ?? ''), manager);
      if (!sale) throw rpcError(ERROR_CODE.FLASH_SALE_NOT_FOUND, HttpStatus.NOT_FOUND, { code });

      const items = await manager.find(FlashSaleItem, {
        where: { flashSaleId: sale.id },
        lock: { mode: 'pessimistic_write' },
      });
      const sold = items.reduce((sum, item) => sum + item.sold, 0);
      if (sold > 0) throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, { reason: 'HAS_SALES', sold });

      await manager.delete(FlashSaleItem, { flashSaleId: sale.id });
      await manager.delete(FlashSale, { id: sale.id });
      return sale.code;
    });

    await this.flashSaleCache.refresh();
    return { deleted: true, code: deletedCode };
  }

  // ---------- bên trong transaction ----------

  /**
   * Khoá chia sẻ (FOR SHARE) các sản phẩm theo mã và theo khoá chính, thứ tự id, rồi các biến thể của chúng: giá thường
   * đọc ở đây không đổi cho tới khi lưu xong, và lần giữ hàng đang chạy (FOR UPDATE) xong trước rồi mới tới lượt quản trị.
   */
  private async lockProducts(
    manager: EntityManager,
    codes: string[],
    ids: string[],
  ): Promise<{ byCode: Map<string, LockedProduct>; byId: Map<string, LockedProduct> }> {
    const query = manager
      .createQueryBuilder(Product, 'p')
      .select(['p.id', 'p.code', 'p.salePrice', 'p.isActive', 'p.stockQuantity'])
      .where('p.code IN (:...codes)', { codes });
    if (ids.length > 0) query.orWhere('p.id IN (:...ids)', { ids });
    const rows = await query.orderBy('p.id', 'ASC').setLock('pessimistic_read').getMany();

    const variantRows: LockedVariantRow[] =
      rows.length > 0 ? await manager.query(LOCK_FLASH_VARIANTS_SQL, [rows.map((product) => String(product.id))]) : [];
    const products: LockedProduct[] = rows.map((product) => ({
      id: String(product.id),
      code: product.code,
      salePrice: product.salePrice,
      isActive: product.isActive,
      stockQuantity: product.stockQuantity,
      variants: (variantRows ?? [])
        .filter((row) => String(row.product_id) === String(product.id))
        .map((row) => ({
          id: String(row.id),
          title: row.title,
          salePrice: row.sale_price ?? product.salePrice,
          stockQuantity: Number(row.stock_quantity),
          isSellable: row.is_sellable !== false,
        })),
    }));
    return {
      byCode: new Map(products.map((product) => [product.code, product])),
      byId: new Map(products.map((product) => [product.id, product])),
    };
  }

  /** Điền id biến thể thật cho mọi dòng (bỏ trống = biến thể mặc định); VARIANT_INVALID khi không thuộc sản phẩm. */
  private withResolvedVariants(
    items: FlashSaleItemInput[],
    products: Map<string, LockedProduct>,
  ): FlashSaleItemInput[] {
    return items.map((item) => {
      const product = products.get(item.productCode);
      const variant = product ? resolveFlashVariant(item, product) : null;
      return variant ? { ...item, variantId: String(variant.id) } : item;
    });
  }

  /** Quy tắc 2: một sản phẩm chỉ ở MỘT đợt (chưa dừng) có khung giờ chồng nhau. */
  private async assertNoOverlap(
    manager: EntityManager,
    items: FlashSaleItemInput[],
    products: Map<string, LockedProduct>,
    window: { startsAt: Date; endsAt: Date },
    excludeSaleId: string | null,
  ): Promise<void> {
    const productIds = items.map((item) => String((products.get(item.productCode) as LockedProduct).id));
    const overlap = await this.flashSaleRepository.findOverlap(
      manager,
      productIds,
      window.startsAt,
      window.endsAt,
      excludeSaleId,
    );
    if (overlap) {
      const product = [...products.values()].find((candidate) => String(candidate.id) === overlap.productId);
      throw rpcError(ERROR_CODE.FLASH_SALE_OVERLAP, HttpStatus.CONFLICT, {
        productCode: product?.code ?? null,
        saleCode: overlap.saleCode,
      });
    }
  }

  private newItemRow(flashSaleId: string, item: FlashSaleItemInput, products: Map<string, LockedProduct>) {
    return {
      flashSaleId,
      productId: String((products.get(item.productCode) as LockedProduct).id),
      variantId: item.variantId ?? null,
      flashPrice: item.flashPrice,
      quota: item.quota,
      sold: 0,
      perOrderLimit: item.perOrderLimit,
      sortOrder: item.sortOrder,
    };
  }

  /** Transaction bằng QueryRunner như tài liệu NestJS hướng dẫn: đợt và các dòng cùng thành công hoặc cùng huỷ. */
  private async inTransaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const result = await work(queryRunner.manager);
      await queryRunner.commitTransaction();
      return result;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }
}
