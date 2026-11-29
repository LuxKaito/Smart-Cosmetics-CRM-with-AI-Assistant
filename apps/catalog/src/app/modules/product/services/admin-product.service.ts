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
import { Product } from '../entities/product.entity';
import { SkinType } from '../entities/skin-type.entity';
import { toProductResponse } from '../mappers/product.mapper';
import { LookupRepository } from '../repositories/lookup.repository';
import { ProductRepository } from '../repositories/product.repository';
import { CategoryIndex } from '../utils/category-index';
import { categorySlugBase, firstFreeSlug, productSlugBase, slugMatchesBase } from '../utils/catalog-slug.util';
import { NormalizedProductInput, normalizeProductInput } from '../utils/product-input.util';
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

/** Các trường của payload đã chuẩn hoá trùng tên và kiểu với cột của sản phẩm, chép thẳng khi sửa. */
const DIRECT_FIELDS = [
  'name',
  'nameEn',
  'sku',
  'salePrice',
  'originalPrice',
  'stockQuantity',
  'volume',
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
        page,
        limit,
      }),
      this.productRepository.stats(inventory.lowStockThreshold, inventory.bestSellerMinSold),
      this.lookupRepository.brandNames(),
    ]);

    return {
      items: products.map((product) =>
        toProductResponse(product, index.chainOf(product.categoryId), index.slugChainOf(product.categoryId)),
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
    if (errors.length > 0) throw validationError(errors);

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
      return { id, code };
    });

    return this.afterWrite(created);
  }

  async update(request: AdminProductUpdateTcpRequest): Promise<AdminProductResponseDto> {
    const code = normalizeCode(request?.code);
    const { value, errors } = normalizeProductInput(request?.payload, { partial: true });
    if (errors.length > 0) throw validationError(errors);

    const updated = await this.inTransaction(async (manager) => {
      // Khoá dòng sản phẩm: hai người cùng sửa một sản phẩm sẽ ghi lần lượt chứ không chồng lên nhau.
      const product = await manager.findOne(Product, { where: { code }, lock: { mode: 'pessimistic_write' } });
      if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);

      const patch: Partial<Product> = Object.fromEntries(
        DIRECT_FIELDS.filter((field) => value[field] !== undefined).map((field) => [field, value[field]]),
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
   * Chỉnh số còn bán được. `delta` cộng/trừ ngay trong câu lệnh nên không ghi đè lên việc giữ hàng của đơn vừa đặt;
   * `stock` đặt thẳng giá trị (dùng khi kiểm kho).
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

    const update = this.dataSource.createQueryBuilder().update(Product);
    const result = hasStock
      ? await update.set({ stockQuantity: stock }).where('code = :code', { code }).execute()
      : await update
          .set({ stockQuantity: () => 'stock_quantity + :delta' })
          .where('code = :code AND stock_quantity + :delta >= 0', { code, delta })
          .execute();

    if (!result.affected) {
      const product = await this.productRepository.findByCode(code);
      if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
      throw rpcError(ERROR_CODE.INSUFFICIENT_STOCK, HttpStatus.BAD_REQUEST, {
        productCode: code,
        available: product.stockQuantity,
        requested: -(delta as number),
      });
    }

    const product = await this.productRepository.findByCode(code);
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
    this.productEventService.emitUpserted([product.id]);
    return this.toResponse(product);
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
