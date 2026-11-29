import { HttpStatus, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  AdminProductDeleteResponseDto,
  AdminProductListQueryDto,
  AdminProductListResponseDto,
  AdminProductOptionsResponseDto,
  AdminProductResponseDto,
} from '@common/interfaces/gateway/admin-product/admin-product.dto';
import { AdminProductUpdateStockTcpRequest, AdminProductUpdateTcpRequest } from '@common/interfaces/tcp/product';
import { rpcError } from '@common/utils/rpc.util';
import { slugify } from '@common/utils/string.util';
import { Brand } from '../entities/brand.entity';
import { Category } from '../entities/category.entity';
import { ProductImage } from '../entities/product-image.entity';
import { ProductVariant } from '../entities/product-variant.entity';
import { Product } from '../entities/product.entity';
import { SkinType } from '../entities/skin-type.entity';
import { toProductResponse, withoutVariants } from '../mappers/product.mapper';
import { LookupRepository } from '../repositories/lookup.repository';
import { ProductRepository } from '../repositories/product.repository';
import { CategoryIndex } from '../utils/category-index';
import { categorySlugBase, firstFreeSlug, productSlugBase, slugMatchesBase } from '../utils/catalog-slug.util';
import { NormalizedProductInput, normalizeProductInput } from '../utils/product-input.util';
import { PRICE_SOURCE_ORDER_SQL } from '../utils/price-source.sql';
import { priceSourceOf } from '../utils/product-variant.util';
import { parseStockState } from '../utils/stock-alert.util';
import { NormalizedVariantInput, normalizeVariantInputs, planVariantChanges } from '../utils/variant-input.util';
import {
  clampLimit,
  clampPage,
  parseBrandNames,
  parseSort,
  searchTerms,
  toPagination,
} from '../utils/product-query.util';
import { SettingsService } from '../../settings/services/settings.service';
import { CategoryService } from './category.service';
import { ProductCodeService } from './product-code.service';
import { ProductEventService } from './product-event.service';

const DEFAULT_PAGE_SIZE = 10;
const MAX_CATEGORY_LEVEL = 4;
const ALL_CATEGORY_LEVELS = [1, 2, 3, 4];
/** Khoá chung khi phải tạo thương hiệu, danh mục hay loại da mới, để hai người cùng gõ một tên không tạo ra hai dòng. */
const LOOKUP_LOCK = 'catalog.lookups';

/** Tên biến thể tạo kèm khi quản trị thêm sản phẩm mà không khai biến thể nào. */
const DEFAULT_VARIANT_TITLE = 'Mặc định';

/**
 * Sau mọi lần ghi biến thể có đổi giá, tồn kho, "đang bán" hay thêm / xoá biến thể (kể cả quản trị chỉ chỉnh tồn kho
 * một biến thể: hết hàng / có hàng lại thì biến thể làm nguồn giá đổi): `products.stock_quantity` = tổng tồn kho các
 * biến thể (cả biến thể không bán: reserve / release / chốt đơn đều cộng trừ theo tổng này), giá cấp sản phẩm = giá của
 * biến thể làm nguồn giá (`PRICE_SOURCE_ORDER_SQL`, như `priceSourceOf`: bán được và còn hàng, rồi bán được, rồi id nhỏ
 * nhất), để `d` luôn có một dòng (FROM t, d rỗng thì cả tổng tồn kho cũng không được ghi). Giá lọc, sắp xếp, % giảm của
 * thẻ đọc cột này. Cùng transaction với lần ghi biến thể.
 */
export const SYNC_PRODUCT_FROM_VARIANTS_SQL = `UPDATE products p
    SET stock_quantity = t.total,
        sale_price = coalesce(d.sale_price, p.sale_price),
        -- Giá gốc chỉ giữ khi cao hơn giá bán (null = không giảm giá), như mapper và variantPricing.
        original_price = CASE WHEN d.original_price > coalesce(d.sale_price, p.sale_price) THEN d.original_price END,
        updated_at = now()
   FROM (SELECT coalesce(sum(stock_quantity), 0)::int AS total FROM product_variants WHERE product_id = $1) t,
        (SELECT sale_price, original_price
           FROM product_variants
          WHERE product_id = $1
          ORDER BY ${PRICE_SOURCE_ORDER_SQL}
          LIMIT 1) d
  WHERE p.id = $1`;

/**
 * Biến thể còn được dùng không: đơn đang giữ hàng (bản ghi RESERVED) hoặc dòng flash sale của đợt chưa dừng, chưa kết
 * thúc. Bản ghi, dòng flash cũ chưa mang biến thể thuộc biến thể mặc định hiện tại ($3). Giỏ hàng không giữ hàng nên không
 * chặn: dòng giỏ của biến thể đã xoá hiện "không còn bán" và bị từ chối khi đặt hàng (VARIANT_INVALID).
 */
export const VARIANT_IN_USE_SQL = `(SELECT 'RESERVED' AS reason
     FROM stock_reservations r
    WHERE r.product_id = $1 AND r.status = 'RESERVED' AND COALESCE(r.variant_id, $3::bigint) = $2::bigint
    LIMIT 1)
 UNION ALL
 (SELECT 'FLASH_SALE' AS reason
     FROM flash_sale_items i
     JOIN flash_sales s ON s.id = i.flash_sale_id
    WHERE i.product_id = $1 AND s.is_active AND s.ends_at > now() AND COALESCE(i.variant_id, $3::bigint) = $2::bigint
    LIMIT 1)`;

/** Khoá dòng sản phẩm trước biến thể (cùng thứ tự khoá với lúc giữ hàng). */
export const LOCK_PRODUCT_SQL = `SELECT id FROM products WHERE id = $1 FOR UPDATE`;

/** Biến thể của một sản phẩm theo id, khoá để chỉnh tồn kho. */
export const STOCK_VARIANTS_SQL = `SELECT id, stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY id FOR UPDATE`;

/** Đặt thẳng tồn kho của một biến thể (kiểm kho). */
export const SET_VARIANT_STOCK_SQL = `UPDATE product_variants SET stock_quantity = $1, updated_at = now()
  WHERE id = $2 AND product_id = $3
  RETURNING id`;

/** Cộng/trừ tồn kho của một biến thể ngay trong câu lệnh: không ghi đè lên phần vừa giữ cho đơn khác. */
export const ADD_VARIANT_STOCK_SQL = `UPDATE product_variants SET stock_quantity = stock_quantity + $1, updated_at = now()
  WHERE id = $2 AND product_id = $3 AND stock_quantity + $1 >= 0
  RETURNING id`;

/** Các trường giá, tồn kho cấp sản phẩm: có biến thể thì do biến thể quyết định, không chép thẳng. */
const VARIANT_OWNED_FIELDS = ['salePrice', 'originalPrice', 'stockQuantity'] as const;

/** `EntityManager.query` của PostgreSQL trả `[dòng, số dòng đổi]` với UPDATE ... RETURNING. */
const returnedRows = (result: unknown): unknown[] =>
  Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as unknown[]) : Array.isArray(result) ? result : [];

/** Các trường của payload đã chuẩn hoá trùng tên và kiểu với cột của sản phẩm, chép thẳng khi sửa. */
const DIRECT_FIELDS = [
  'name',
  'nameEn',
  'sku',
  'salePrice',
  'originalPrice',
  'stockQuantity',
  'volume',
  'variantLabel',
  'origin',
  'benefits',
  'shortDescription',
  'description',
  'ingredients',
  'usageInstructions',
  'isActive',
] as const satisfies readonly (keyof NormalizedProductInput & keyof Product)[];

const validationError = (details: string[]) => rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, details);
const normalizeCode = (code: unknown) => (typeof code === 'string' ? code.trim().toUpperCase() : '');
const insertedId = (result: { identifiers: Record<string, unknown>[] }) => String(result.identifiers[0]['id']);
/** Hai đoạn chữ giống nhau khi bỏ qua cách gõ dấu (NFC) và khoảng trắng; null / rỗng coi như nhau. */
const sameText = (a: string | null | undefined, b: string | null | undefined) => {
  const plain = (value: string | null | undefined) => (value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  return plain(a) === plain(b);
};

/** Cột biến thể mà đổi thì phải tính lại tổng kho, giá cấp sản phẩm (SYNC_PRODUCT_FROM_VARIANTS_SQL). */
const PRODUCT_AFFECTING_FIELDS = ['salePrice', 'originalPrice', 'stockQuantity', 'isSellable'] as const;

/**
 * Các cột của một biến thể đang có cần ghi theo dòng form (rỗng = không đổi gì). Quy tắc tồn kho xem `saveVariants`;
 * ô tồn kho đã sửa mà kho đã khác số lúc mở form thì ném 409 VARIANT_STOCK_CHANGED.
 */
const variantPatch = (variant: ProductVariant, input: NormalizedVariantInput): Partial<ProductVariant> => {
  const patch: Partial<ProductVariant> = {};
  if (input.title !== variant.title) patch.title = input.title;
  if (input.sku !== (variant.sku ?? null)) patch.sku = input.sku;
  if (input.salePrice !== variant.salePrice) patch.salePrice = input.salePrice;
  // Giá gốc so theo giá hiệu lực: cột 0 hoặc không cao hơn giá bán là "không giảm giá" (form hiện trống, gửi null).
  const shownOriginal =
    variant.originalPrice !== null && variant.originalPrice > (variant.salePrice ?? 0) ? variant.originalPrice : null;
  const originalChanged = input.originalPrice !== shownOriginal;
  if (originalChanged || (input.salePrice !== variant.salePrice && input.originalPrice !== variant.originalPrice)) {
    patch.originalPrice = input.originalPrice;
  }
  if (input.isSellable !== (variant.isSellable !== false)) patch.isSellable = input.isSellable;
  if (input.imageUrl !== (variant.imageUrl ?? null)) patch.imageUrl = input.imageUrl;

  const expected = input.expectedStockQuantity;
  const stockTouched =
    expected === undefined ? input.stockQuantity !== variant.stockQuantity : input.stockQuantity !== expected;
  if (stockTouched && expected !== undefined && expected !== variant.stockQuantity) {
    throw rpcError(ERROR_CODE.VARIANT_STOCK_CHANGED, HttpStatus.CONFLICT, {
      variantId: String(variant.id),
      current: variant.stockQuantity,
    });
  }
  if (stockTouched && input.stockQuantity !== variant.stockQuantity) patch.stockQuantity = input.stockQuantity;
  return patch;
};

/** Quản trị sản phẩm (mục 6.9 của tài liệu thiết kế): danh sách, thêm, sửa, ẩn, hiện lại, chỉnh tồn kho. */
@Injectable()
export class AdminProductService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly productRepository: ProductRepository,
    private readonly lookupRepository: LookupRepository,
    private readonly categoryService: CategoryService,
    private readonly productCodeService: ProductCodeService,
    private readonly productEventService: ProductEventService,
    private readonly settingsService: SettingsService,
  ) {}

  async getList(query: AdminProductListQueryDto): Promise<AdminProductListResponseDto> {
    const index = await this.categoryService.getIndex();
    const page = clampPage(query?.page);
    const limit = clampLimit(query?.limit ?? DEFAULT_PAGE_SIZE);

    // "Sắp hết hàng" (còn 1 … lowStockThreshold) và "bán chạy" (đã bán từ bestSellerMinSold): ngưỡng của trang Cài đặt.
    const inventory = await this.settingsService.inventory();
    const [[products, total], stats, brands] = await Promise.all([
      this.productRepository.findPage({
        categoryIds: query?.category ? index.idsUnder(query.category, ALL_CATEGORY_LEVELS) : undefined,
        brands: parseBrandNames(query?.brand, undefined),
        isActive: typeof query?.isActive === 'boolean' ? query.isActive : undefined,
        terms: searchTerms(query?.search),
        rankByName: !query?.sort,
        sort: parseSort(query?.sort),
        stockState: parseStockState(query?.stock),
        lowStockThreshold: inventory.lowStockThreshold,
        page,
        limit,
      }),
      this.productRepository.stats(inventory.lowStockThreshold, inventory.bestSellerMinSold),
      this.lookupRepository.brandNames(),
    ]);

    return {
      items: products.map((product) =>
        withoutVariants(
          toProductResponse(product, index.chainOf(product.categoryId), index.slugChainOf(product.categoryId)),
        ),
      ),
      pagination: toPagination(page, limit, total),
      stats,
      filters: { categories: index.summary().categories, brands },
    };
  }

  /** Một sản phẩm theo mã, kể cả sản phẩm đã ẩn. */
  async getOne(code: string): Promise<AdminProductResponseDto> {
    const product = await this.productRepository.findByCode(normalizeCode(code));
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
    return this.toResponse(product);
  }

  private async toResponse(product: Product): Promise<AdminProductResponseDto> {
    const index = await this.categoryService.getIndex();
    return {
      product: toProductResponse(product, index.chainOf(product.categoryId), index.slugChainOf(product.categoryId)),
    };
  }

  async getOptions(): Promise<AdminProductOptionsResponseDto> {
    const [index, brands, skinTypes] = await Promise.all([
      this.categoryService.getIndex(),
      this.lookupRepository.brandNames(),
      this.lookupRepository.skinTypeNames(),
    ]);
    return { categories: index.tree(), brands, skinTypes };
  }

  async create(payload: unknown): Promise<AdminProductResponseDto> {
    const { value, errors } = normalizeProductInput(payload, { partial: false });
    const variantInput = normalizeVariantInputs((payload as Record<string, unknown> | null)?.['variants']);
    errors.push(...variantInput.errors);
    // Không khai biến thể: một biến thể "Mặc định" mang giá, tồn kho của form (giá phải > 0 mới bán được).
    const variants: NormalizedVariantInput[] = variantInput.value ?? [
      {
        variantId: undefined,
        title: DEFAULT_VARIANT_TITLE,
        sku: value.sku ?? null,
        salePrice: value.salePrice ?? 0,
        originalPrice:
          value.originalPrice !== undefined &&
          value.originalPrice !== null &&
          value.originalPrice > (value.salePrice ?? 0)
            ? value.originalPrice
            : null,
        stockQuantity: value.stockQuantity ?? 0,
        isSellable: true,
        imageUrl: null,
      },
    ];
    if (!variantInput.value && value.salePrice !== undefined && value.salePrice <= 0) {
      errors.push('sale_price: giá bán phải lớn hơn 0');
    }
    if (errors.length > 0) throw validationError(errors);
    planVariantChanges([], variants);

    const created = await this.inTransaction(async (manager) => {
      const brandId = await this.resolveBrandId(manager, value.brand ?? null);
      const categoryId = (await this.resolveCategoryId(manager, value.categoryPath, null)) ?? null;
      const code = await this.productCodeService.next(manager);
      const slug = await this.resolveSlug(manager, value, { code, id: null, slug: null });

      const id = insertedId(
        await manager.insert(Product, {
          code,
          slug,
          name: value.name,
          nameEn: value.nameEn ?? null,
          sku: value.sku ?? null,
          brandId,
          categoryId,
          salePrice: value.salePrice,
          originalPrice: value.originalPrice ?? null,
          stockQuantity: value.stockQuantity ?? 0,
          volume: value.volume ?? null,
          variantLabel: value.variantLabel ?? null,
          origin: value.origin ?? null,
          benefits: value.benefits ?? null,
          shortDescription: value.shortDescription ?? null,
          description: value.description ?? null,
          ingredients: value.ingredients ?? null,
          usageInstructions: value.usageInstructions ?? null,
          isActive: value.isActive ?? true,
        }),
      );
      await this.saveImages(manager, id, value.images ?? [], true);
      await this.saveSkinTypes(manager, id, value.skinTypes ?? []);
      for (const variant of variants) await this.insertVariant(manager, id, variant);
      await manager.query(SYNC_PRODUCT_FROM_VARIANTS_SQL, [id]);
      return { id, code };
    });

    return this.afterWrite(created);
  }

  async update(request: AdminProductUpdateTcpRequest): Promise<AdminProductResponseDto> {
    const code = normalizeCode(request?.code);
    const { value, errors } = normalizeProductInput(request?.payload, { partial: true });
    const variantInput = normalizeVariantInputs(
      (request?.payload as Record<string, unknown> | undefined)?.['variants'],
    );
    errors.push(...variantInput.errors);
    if (errors.length > 0) throw validationError(errors);

    const updated = await this.inTransaction(async (manager) => {
      // Khoá dòng sản phẩm: hai người cùng sửa một sản phẩm sẽ ghi lần lượt chứ không chồng lên nhau.
      const product = await manager.findOne(Product, { where: { code }, lock: { mode: 'pessimistic_write' } });
      if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
      // Rồi khoá các biến thể (sản phẩm trước, biến thể sau: cùng thứ tự với lúc giữ hàng).
      const variants = await manager.find(ProductVariant, {
        where: { productId: product.id },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const hasVariants = variants.length > 0 || variantInput.value !== undefined;

      const patch: Partial<Product> = Object.fromEntries(
        DIRECT_FIELDS.filter(
          (field) =>
            value[field] !== undefined && !(hasVariants && (VARIANT_OWNED_FIELDS as readonly string[]).includes(field)),
        ).map((field) => [field, value[field]]),
      );

      // Quản trị sửa mô tả chữ thường: bỏ mô tả HTML (nạp từ trang nguồn) để trang chi tiết hiện đúng chữ vừa sửa.
      // Form luôn gửi lại mô tả đang có, nên chỉ coi là "sửa" khi chữ khác thật (bỏ qua khác biệt khoảng trắng).
      if (value.description !== undefined && !sameText(value.description, product.description)) {
        patch.descriptionHtml = null;
      }

      if (value.brand !== undefined) patch.brandId = await this.resolveBrandId(manager, value.brand);
      const categoryId = await this.resolveCategoryId(manager, value.categoryPath, product.categoryId);
      if (categoryId !== undefined) patch.categoryId = categoryId;
      // Form sửa luôn gửi lại slug đang có: slug gửi lên khác slug hiện tại mới là người quản trị tự gõ slug mới.
      // Còn lại, đổi tên thì slug đổi theo tên (slug cũ không giữ; link theo mã SP vẫn chuyển hướng tới slug mới).
      const slug = await this.resolveSlug(
        manager,
        { ...value, slug: value.slug && value.slug !== product.slug ? value.slug : undefined },
        product,
      );
      if (slug !== product.slug) patch.slug = slug;

      if (Object.keys(patch).length > 0) await manager.update(Product, product.id, patch);
      if (value.images) await this.saveImages(manager, product.id, value.images, value.replaceImages === true);
      if (value.skinTypes) await this.saveSkinTypes(manager, product.id, value.skinTypes);

      const variantsChanged = variantInput.value
        ? await this.saveVariants(manager, product.id, variants, variantInput.value)
        : await this.applyLegacyPriceStock(manager, product, variants, value);
      if (variantsChanged) await manager.query(SYNC_PRODUCT_FROM_VARIANTS_SQL, [product.id]);
      return { id: product.id, code };
    });

    return this.afterWrite(updated);
  }

  /** Xoá mềm: ẩn sản phẩm khỏi cửa hàng. Đơn cũ, đánh giá và phần giữ hàng vẫn tham chiếu được tới sản phẩm. */
  async remove(rawCode: string): Promise<AdminProductDeleteResponseDto> {
    const code = normalizeCode(rawCode);
    const product = await this.productRepository.findByCode(code);
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);

    if (product.isActive) {
      await this.dataSource.manager.update(Product, product.id, { isActive: false });
      this.productEventService.emitUpserted([product.id]);
    }
    return { deleted: true, disabled: true };
  }

  /**
   * Chỉnh số còn bán được của MỘT biến thể (tồn kho nằm ở biến thể), rồi tính lại tổng tồn kho và giá cấp sản phẩm
   * (SYNC_PRODUCT_FROM_VARIANTS_SQL) trong cùng transaction. `delta` cộng/trừ ngay trong câu lệnh nên không ghi đè lên việc giữ hàng của đơn vừa đặt; `stock` đặt
   * thẳng giá trị (dùng khi kiểm kho). Sản phẩm nhiều biến thể phải gửi `variantId` (400 VARIANT_REQUIRED).
   */
  async updateStock(request: AdminProductUpdateStockTcpRequest): Promise<AdminProductResponseDto> {
    const code = normalizeCode(request?.code);
    const { stock, delta } = request ?? {};
    const hasStock = stock !== undefined && stock !== null;
    const hasDelta = delta !== undefined && delta !== null;
    if (hasStock === hasDelta) throw validationError(['stock: gửi đúng một trong hai trường stock hoặc delta']);
    if (hasStock && (!Number.isInteger(stock) || stock < 0)) {
      throw validationError(['stock: tồn kho phải là số nguyên từ 0 trở lên']);
    }
    if (hasDelta && !Number.isInteger(delta)) throw validationError(['delta: phải là số nguyên']);
    const requestedVariant = typeof request?.variantId === 'string' ? request.variantId.trim() : '';

    const current = await this.productRepository.findByCode(code);
    if (!current) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);

    await this.inTransaction(async (manager) => {
      await manager.query(LOCK_PRODUCT_SQL, [current.id]);
      const variants = ((await manager.query(STOCK_VARIANTS_SQL, [current.id])) ?? []) as {
        id: string;
        stock_quantity: number;
      }[];
      if (variants.length === 0) return this.updateProductStock(manager, code, hasStock ? stock : undefined, delta);

      let variant = variants[0];
      if (requestedVariant) {
        const found = variants.find((row) => String(row.id) === requestedVariant);
        if (!found) {
          throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
            productCode: code,
            variantId: requestedVariant,
          });
        }
        variant = found;
      } else if (variants.length > 1) {
        throw rpcError(ERROR_CODE.VARIANT_REQUIRED, HttpStatus.BAD_REQUEST, { productCode: code });
      }

      const changed = returnedRows(
        hasStock
          ? await manager.query(SET_VARIANT_STOCK_SQL, [stock, String(variant.id), current.id])
          : await manager.query(ADD_VARIANT_STOCK_SQL, [delta, String(variant.id), current.id]),
      );
      if (changed.length === 0) {
        throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, {
          productCode: code,
          variantId: String(variant.id),
          available: Number(variant.stock_quantity),
          requested: -(delta as number),
        });
      }
      // Tổng tồn kho VÀ giá: biến thể vừa hết hàng / có hàng lại có thể đổi biến thể làm nguồn giá.
      await manager.query(SYNC_PRODUCT_FROM_VARIANTS_SQL, [current.id]);
    });

    const product = await this.productRepository.findByCode(code);
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
    this.productEventService.emitUpserted([product.id]);
    return this.toResponse(product);
  }

  /** Sản phẩm chưa có biến thể (dữ liệu cũ): chỉnh tồn kho cấp sản phẩm như trước. */
  private async updateProductStock(
    manager: EntityManager,
    code: string,
    stock: number | undefined,
    delta: number | undefined,
  ): Promise<void> {
    const update = manager.createQueryBuilder().update(Product);
    const result =
      stock !== undefined
        ? await update.set({ stockQuantity: stock }).where('code = :code', { code }).execute()
        : await update
            .set({ stockQuantity: () => 'stock_quantity + :delta' })
            .where('code = :code AND stock_quantity + :delta >= 0', { code, delta })
            .execute();
    if (!result.affected) {
      const product = await manager.findOne(Product, { where: { code } });
      throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, {
        productCode: code,
        available: product?.stockQuantity ?? 0,
        requested: -(delta as number),
      });
    }
  }

  /** Việc làm sau khi transaction đã commit: bỏ cache danh mục (có thể vừa tạo danh mục mới), phát sự kiện, đọc lại. */
  private async afterWrite({ id, code }: { id: string; code: string }): Promise<AdminProductResponseDto> {
    this.categoryService.invalidate();
    this.productEventService.emitUpserted([id]);
    return this.getOne(code);
  }

  // ---------- các bước bên trong transaction ----------

  /** Tìm thương hiệu theo tên (không phân biệt hoa thường), chưa có thì tạo. `null` là sản phẩm không có thương hiệu. */
  private async resolveBrandId(manager: EntityManager, name: string | null): Promise<string | null> {
    if (name === null) return null;

    const find = () => manager.createQueryBuilder(Brand, 'b').where('lower(b.name) = lower(:name)', { name }).getOne();
    let brand = await find();
    if (brand) return brand.id;

    await this.lockLookups(manager);
    brand = await find();
    if (brand) return brand.id;

    const base = slugify(name) || 'thuong-hieu';
    let slug = base;
    for (let n = 2; await manager.existsBy(Brand, { slug }); n += 1) slug = `${base}-${n}`;
    return insertedId(await manager.insert(Brand, { name, slug }));
  }

  /**
   * Tên các cấp danh mục -> id danh mục của sản phẩm; cấp nào chưa có thì tạo bên dưới cấp sâu nhất tìm được.
   * Trả `undefined` khi không cần đổi: payload không gửi danh mục, hoặc chỉ gửi lại các cấp trên của danh mục hiện tại
   * (form sửa chỉ có ô cấp 1 và cấp 2; nếu coi đó là danh mục mới thì mỗi lần lưu sẽ kéo sản phẩm lên cấp 2).
   */
  private async resolveCategoryId(
    manager: EntityManager,
    path: string[] | undefined,
    currentCategoryId: string | null,
  ): Promise<string | undefined> {
    if (!path || path.length === 0) return undefined;

    let index = await this.loadCategoryIndex(manager);
    if (index.resolvePath(path).missing.length > 0) {
      // Sắp tạo danh mục: lấy khoá rồi đọc lại, phòng khi người khác vừa tạo đúng danh mục đó.
      await this.lockLookups(manager);
      index = await this.loadCategoryIndex(manager);
    }

    const { node, missing } = index.resolvePath(path);
    if ((node?.level ?? 0) + missing.length > MAX_CATEGORY_LEVEL) {
      throw validationError([`categories: danh mục chỉ có tối đa ${MAX_CATEGORY_LEVEL} cấp`]);
    }
    if (missing.length === 0) {
      if (node && currentCategoryId && index.isAncestorOrSelf(node.id, currentCategoryId)) return undefined;
      return node?.id;
    }

    let parent = node ? await manager.findOneByOrFail(Category, { id: node.id }) : null;
    for (const name of missing) {
      // Cùng quy tắc với dữ liệu nạp sẵn và lệnh chuyển slug (tools/seed/slug-rules.js).
      const slug = await firstFreeSlug(categorySlugBase(name, parent?.slug ?? null), (candidate) =>
        manager.existsBy(Category, { slug: candidate }),
      );

      const [{ next }] = await manager.query('SELECT coalesce(max(sort_order), 0) + 1 AS next FROM categories');
      const id = insertedId(
        await manager.insert(Category, {
          parentId: parent?.id ?? null,
          name,
          slug,
          level: (parent?.level ?? 0) + 1,
          sortOrder: Number(next),
        }),
      );
      parent = await manager.findOneByOrFail(Category, { id });
    }
    return parent?.id;
  }

  /** Đọc cây danh mục ngay trong transaction (không dùng bản cache) để thấy cả danh mục vừa tạo. */
  private async loadCategoryIndex(manager: EntityManager): Promise<CategoryIndex> {
    const categories = await manager.find(Category, {
      select: { id: true, parentId: true, name: true, slug: true, level: true, sortOrder: true },
    });
    return new CategoryIndex(
      categories.map(({ id, parentId, name, slug, level, sortOrder }) => ({
        id,
        parentId,
        name,
        slug,
        level,
        sortOrder,
      })),
    );
  }

  /**
   * Slug của sản phẩm sau lần ghi này.
   * - Slug tự gõ (`value.slug`): phải chưa có sản phẩm khác dùng.
   * - Còn lại sinh từ tên (`slugify(tên)`, trùng thì -2, -3…; xem catalog-slug.util). Sửa mà không đổi tên, hoặc tên mới
   *   ra cùng slug gốc, thì giữ slug đang có để link không đổi vô cớ.
   *
   * @param current sản phẩm đang sửa; khi thêm mới thì `id` và `slug` là null
   */
  private async resolveSlug(
    manager: EntityManager,
    value: NormalizedProductInput,
    current: { id: string | null; code: string; slug: string | null; name?: string },
  ): Promise<string> {
    const takenByOther = async (slug: string) => {
      const owner = await manager.findOne(Product, { where: { slug }, select: { id: true } });
      return Boolean(owner && owner.id !== current.id);
    };

    if (value.slug) {
      if (await takenByOther(value.slug)) {
        throw rpcError(ERROR_CODE.PRODUCT_SLUG_EXISTS, HttpStatus.CONFLICT, { slug: value.slug });
      }
      return value.slug;
    }

    const name = value.name ?? current.name ?? '';
    const base = productSlugBase(name, current.code);
    // Form sửa gửi lại cả tên khi chỉ đổi giá: tên không đổi thì giữ slug (kể cả slug quản trị tự gõ trước đó).
    const renamed = value.name !== undefined && value.name !== current.name;
    if (current.slug && (!renamed || slugMatchesBase(current.slug, base))) return current.slug;
    return firstFreeSlug(base, takenByOther);
  }

  /**
   * Ghi bộ ảnh theo đúng thứ tự `urls` (ảnh đầu là ảnh đại diện). Dòng ảnh có sẵn cùng đường dẫn được giữ lại để không
   * mất `public_id` của tệp đã tải lên qua dịch vụ media.
   *
   * @param replace false: chỉ đặt `urls[0]` làm ảnh đại diện, các ảnh khác giữ nguyên phía sau
   */
  private async saveImages(manager: EntityManager, productId: string, urls: string[], replace: boolean): Promise<void> {
    const existing = await manager.find(ProductImage, { where: { productId }, order: { sortOrder: 'ASC', id: 'ASC' } });

    let ordered = urls;
    if (!replace) {
      if (urls.length === 0) return;
      ordered = [urls[0], ...existing.map((image) => image.url).filter((url) => url !== urls[0])];
    }
    ordered = [...new Set(ordered)];

    const byUrl = new Map<string, ProductImage>();
    const duplicates: string[] = [];
    for (const image of existing) {
      if (byUrl.has(image.url)) duplicates.push(image.id);
      else byUrl.set(image.url, image);
    }
    const removed = [...byUrl.values()].filter((image) => !ordered.includes(image.url)).map((image) => image.id);
    if (removed.length + duplicates.length > 0) await manager.delete(ProductImage, [...removed, ...duplicates]);

    for (const [position, url] of ordered.entries()) {
      const isPrimary = position === 0;
      const current = byUrl.get(url);
      if (!current) {
        await manager.insert(ProductImage, { productId, url, publicId: null, sortOrder: position, isPrimary });
      } else if (current.sortOrder !== position || current.isPrimary !== isPrimary) {
        await manager.update(ProductImage, current.id, { sortOrder: position, isPrimary });
      }
    }
  }

  /** Thay toàn bộ loại da của sản phẩm; tên chưa có trong bảng tra cứu thì thêm. */
  private async saveSkinTypes(manager: EntityManager, productId: string, names: string[]): Promise<void> {
    const key = (name: string) => name.toLocaleLowerCase('vi');
    const load = async () =>
      new Map((await manager.find(SkinType)).map((skinType) => [key(skinType.name), skinType.id]));

    let known = await load();
    if (names.some((name) => !known.has(key(name)))) {
      await this.lockLookups(manager);
      known = await load();
      for (const name of names.filter((item) => !known.has(key(item)))) {
        const inserted = await manager.insert(SkinType, { name });
        known.set(key(name), Number(inserted.identifiers[0]['id']));
      }
    }

    await manager.query('DELETE FROM product_skin_types WHERE product_id = $1', [productId]);
    for (const name of names) {
      await manager.query('INSERT INTO product_skin_types (product_id, skin_type_id) VALUES ($1, $2)', [
        productId,
        known.get(key(name)),
      ]);
    }
  }

  /**
   * Ghi cả bộ biến thể theo danh sách quản trị gửi (quy tắc trong `planVariantChanges`). Biến thể bị bỏ mà còn đơn giữ
   * hàng hoặc flash sale đang mở dùng thì 409 VARIANT_IN_USE và không ghi gì (transaction hoàn tác).
   *
   * Tồn kho là số tuyệt đối, form mở từ trước có thể đã cũ (`current` đọc dưới khoá FOR UPDATE trong cùng transaction):
   * - ô tồn kho không sửa (`stockQuantity === expectedStockQuantity`): không đụng tồn kho, kể cả khi kho vừa đổi;
   * - ô đã sửa mà tồn kho hiện tại khác số lúc mở form: 409 VARIANT_STOCK_CHANGED { variantId, current }, không ghi gì;
   * - không gửi `expectedStockQuantity` (client cũ): ghi khi khác số hiện tại.
   * Mỗi biến thể chỉ ghi các cột đổi. Trả true khi có đổi thứ ảnh hưởng tới sản phẩm (giá, tồn kho, "đang bán", thêm,
   * xoá) để bên gọi mới tính lại tổng kho và giá sản phẩm.
   */
  private async saveVariants(
    manager: EntityManager,
    productId: string,
    current: ProductVariant[],
    inputs: NormalizedVariantInput[],
  ): Promise<boolean> {
    const plan = planVariantChanges(
      current.map((variant) => String(variant.id)),
      inputs,
    );
    const defaultId = current[0] ? String(current[0].id) : null;
    for (const id of plan.remove) {
      const rows = ((await manager.query(VARIANT_IN_USE_SQL, [productId, id, defaultId])) ?? []) as {
        reason: string;
      }[];
      if (rows.length > 0) {
        const variant = current.find((item) => String(item.id) === id);
        throw rpcError(ERROR_CODE.VARIANT_IN_USE, HttpStatus.CONFLICT, {
          variantId: id,
          title: variant?.title ?? null,
          reason: rows[0].reason,
        });
      }
    }

    const patches = plan.update.map(({ id, input }) => {
      const variant = current.find((item) => String(item.id) === id) as ProductVariant;
      return { id, patch: variantPatch(variant, input) };
    });

    if (plan.remove.length > 0) await manager.delete(ProductVariant, plan.remove);
    let affectsProduct = plan.remove.length > 0 || plan.create.length > 0;
    for (const { id, patch } of patches) {
      if (Object.keys(patch).length === 0) continue;
      await manager.update(ProductVariant, id, patch);
      if (PRODUCT_AFFECTING_FIELDS.some((field) => field in patch)) affectsProduct = true;
    }
    for (const input of plan.create) await this.insertVariant(manager, productId, input);
    return affectsProduct;
  }

  /**
   * Form cũ (không gửi `variants`) ở sản phẩm đã có biến thể: giá, tồn kho cấp sản phẩm chỉ là bản sao, nên chỉ coi là
   * "sửa" khi giá trị gửi lên khác giá trị đang hiển thị. Giá đổi -> ghi vào biến thể làm nguồn giá (`priceSourceOf`:
   * giá sản phẩm đang hiện là của biến thể này); tồn kho đổi -> ghi vào biến thể duy nhất, sản phẩm nhiều biến thể thì
   * 400 VARIANT_REQUIRED (phải sửa từng biến thể). Trả true khi có ghi.
   */
  private async applyLegacyPriceStock(
    manager: EntityManager,
    product: Product,
    variants: ProductVariant[],
    value: NormalizedProductInput,
  ): Promise<boolean> {
    const defaultVariant = priceSourceOf(variants);
    if (!defaultVariant) return false;

    // Form hiện giá gốc null khi không cao hơn giá bán (mapper): so trên cùng quy ước, để lưu lại form không đổi gì
    // không bị coi là sửa giá. Mỗi trường chỉ ghi khi chính nó đổi.
    const shownOriginal = (original: number | null | undefined, sale: number) =>
      original !== null && original !== undefined && original > sale ? original : null;
    const saleChanged = value.salePrice !== undefined && value.salePrice !== product.salePrice;
    const originalChanged =
      value.originalPrice !== undefined &&
      shownOriginal(value.originalPrice, value.salePrice ?? product.salePrice) !==
        shownOriginal(product.originalPrice, product.salePrice);
    const priceChanged = saleChanged || originalChanged;
    const stockChanged = value.stockQuantity !== undefined && value.stockQuantity !== product.stockQuantity;
    if (stockChanged && variants.length > 1) {
      throw rpcError(ERROR_CODE.VARIANT_REQUIRED, HttpStatus.BAD_REQUEST, {
        productCode: product.code,
        reason: 'Sản phẩm có nhiều biến thể: sửa tồn kho ở từng biến thể.',
      });
    }
    if (!priceChanged && !stockChanged) return false;

    if (saleChanged && (value.salePrice as number) <= 0) throw validationError(['sale_price: giá bán phải lớn hơn 0']);
    await manager.update(ProductVariant, String(defaultVariant.id), {
      ...(saleChanged ? { salePrice: value.salePrice } : {}),
      ...(originalChanged ? { originalPrice: value.originalPrice ?? null } : {}),
      ...(stockChanged ? { stockQuantity: value.stockQuantity } : {}),
    });
    return true;
  }

  private async insertVariant(manager: EntityManager, productId: string, input: NormalizedVariantInput): Promise<void> {
    await manager.insert(ProductVariant, {
      productId,
      title: input.title,
      sku: input.sku,
      salePrice: input.salePrice,
      originalPrice: input.originalPrice,
      stockQuantity: input.stockQuantity,
      isSellable: input.isSellable,
      imageUrl: input.imageUrl,
    });
  }

  private async lockLookups(manager: EntityManager): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [LOOKUP_LOCK]);
  }

  /** Transaction bằng QueryRunner như tài liệu NestJS hướng dẫn: mọi bảng của một lần ghi sản phẩm cùng thành công hoặc cùng huỷ. */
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
