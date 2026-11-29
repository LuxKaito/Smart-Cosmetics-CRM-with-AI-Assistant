import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  ProductDetailResponseDto,
  ProductFiltersResponseDto,
  ProductListQueryDto,
  ProductListResponseDto,
} from '@common/interfaces/gateway/product/product.dto';
import {
  GetProductsByCodesTcpRequest,
  LowStockProductTcpResponse,
  LowStockTcpRequest,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { CatalogProductSnapshotTcpResponse } from '@common/interfaces/tcp/product';
import { rpcError } from '@common/utils/rpc.util';
import { toProductSnapshot } from '../mappers/product-snapshot.mapper';
import { toLowStockVariant } from '../utils/stock-alert.util';
import { toProductResponse, withoutVariants } from '../mappers/product.mapper';
import { ProductRepository } from '../repositories/product.repository';
import { PRODUCT_CODE_PATTERN } from '../utils/catalog-slug.util';
import { CategoryIndex } from '../utils/category-index';
import { toBrandOptions, toPriceRange, toSkinTypeOptions } from '../utils/product-filters.util';
import {
  clampLimit,
  clampPage,
  parseBrandNames,
  parseProductCodes,
  parseSort,
  searchTerms,
  toPagination,
} from '../utils/product-query.util';
import { applyFlashSale } from '../../flash-sale/mappers/flash-sale.mapper';
import { FlashSaleCacheService } from '../../flash-sale/services/flash-sale-cache.service';
import { SettingsService } from '../../settings/services/settings.service';
import { CategoryService } from './category.service';

/** Frontend gọi "category" cho danh mục cấp 1–2 và "subcategory" cho cấp 3–4. */
const CATEGORY_LEVELS = [1, 2];
const SUBCATEGORY_LEVELS = [3, 4];

/** Một giỏ hàng hay một đơn không bao giờ tới con số này; chặn để một lời gọi sai không kéo cả bảng sản phẩm. */
const MAX_CODES_PER_CALL = 500;
const DEFAULT_LOW_STOCK_LIMIT = 5;
const MAX_LOW_STOCK_LIMIT = 100;

@Injectable()
export class ProductService {
  constructor(
    private readonly productRepository: ProductRepository,
    private readonly categoryService: CategoryService,
    private readonly settingsService: SettingsService,
    private readonly flashSaleCache: FlashSaleCacheService,
  ) {}

  async getList(query: ProductListQueryDto): Promise<ProductListResponseDto> {
    const index = await this.categoryService.getIndex();
    const page = clampPage(query.page);
    const limit = clampLimit(query.limit);

    const [products, total] = await this.productRepository.findPage({
      categoryIds: ProductService.resolveCategoryIds(index, query),
      brands: parseBrandNames(query.brand, query.brands),
      skinType: query.skin_type,
      minPrice: query.minPrice,
      maxPrice: query.maxPrice,
      inStock: query.inStock,
      isActive: true,
      terms: searchTerms(query.search),
      rankByName: !query.sort,
      sort: parseSort(query.sort),
      page,
      limit,
    });

    // Sắp xếp, lọc theo giá ở trên vẫn chạy trên giá thường trong SQL (quy tắc 10); giá hiển thị là giá flash.
    const now = new Date();
    return {
      // Thẻ sản phẩm chỉ cần price_min / price_max, không cần mảng biến thể.
      items: products.map((product) =>
        withoutVariants(
          applyFlashSale(
            toProductResponse(product, index.chainOf(product.categoryId), index.slugChainOf(product.categoryId)),
            this.flashSaleCache.activeEntry(product.id, now),
            now,
          ),
        ),
      ),
      pagination: toPagination(page, limit, total),
    };
  }

  /** Một sản phẩm đang bán theo mã SP (SP000001, không phân biệt hoa thường) hoặc theo slug. */
  async getOne(codeOrSlug: string): Promise<ProductDetailResponseDto> {
    const key = String(codeOrSlug ?? '').trim();
    const product = key
      ? PRODUCT_CODE_PATTERN.test(key)
        ? await this.productRepository.findActiveByCode(key)
        : await this.productRepository.findActiveBySlug(key)
      : null;
    if (!product) {
      throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND);
    }

    const index = await this.categoryService.getIndex();
    const now = new Date();
    return {
      product: applyFlashSale(
        toProductResponse(product, index.chainOf(product.categoryId), index.slugChainOf(product.categoryId)),
        this.flashSaleCache.activeEntry(product.id, now),
        now,
      ),
    };
  }

  /**
   * Thương hiệu và loại da cho bộ lọc công khai, kèm số sản phẩm đang bán (cùng điều kiện `isActive` với `getList`),
   * và khoảng giá bán thật. Lựa chọn không còn sản phẩm đang bán bị bỏ để khách không chọn phải bộ lọc rỗng.
   */
  async getFilters(): Promise<ProductFiltersResponseDto> {
    const [brandRows, skinTypeRows, priceRow] = await Promise.all([
      this.productRepository.activeBrandCounts(),
      this.productRepository.activeSkinTypeCounts(),
      this.productRepository.activePriceRange(),
    ]);
    return {
      brands: toBrandOptions(brandRows),
      skinTypes: toSkinTypeOptions(skinTypeRows),
      priceRange: toPriceRange(priceRow),
    };
  }

  /**
   * Giá, tồn, tên, ảnh hiện tại của các mã SP, theo đúng thứ tự mã được hỏi. Mã không tồn tại thì không có trong
   * kết quả; sản phẩm đã ẩn vẫn được trả kèm `isActive = false`. Giá, tồn kho theo biến thể ở `variants`; giá luôn là
   * giá thường, dòng flash đang chạy đi riêng ở đúng biến thể được gắn suất để order tự quyết (giới hạn mỗi đơn, đủ suất).
   */
  async getByCodes(request: GetProductsByCodesTcpRequest): Promise<CatalogProductSnapshotTcpResponse[]> {
    const codes = parseProductCodes(request, MAX_CODES_PER_CALL);

    const products = await this.productRepository.findByCodes(codes);
    const byCode = new Map(products.map((product) => [product.code, product]));
    const now = new Date();
    return codes.flatMap((code) => {
      const product = byCode.get(code);
      if (!product) return [];
      return [toProductSnapshot(product, this.flashSaleCache.activeEntry(product.id, now), now)];
    });
  }

  /**
   * PHÂN LOẠI sắp hết hàng (trang tổng quan của admin): còn 1..ngưỡng, mỗi dòng một phân loại kèm tên phân loại. Không
   * gửi `threshold` thì dùng `inventory.lowStockThreshold` của trang Cài đặt, cùng ngưỡng và cùng điều kiện với thẻ
   * "Sắp hết hàng" của danh sách sản phẩm (stock-alert.util).
   */
  async getLowStock(request: LowStockTcpRequest): Promise<LowStockProductTcpResponse[]> {
    const threshold = Number.isFinite(request?.threshold)
      ? Math.trunc(request.threshold as number)
      : (await this.settingsService.inventory()).lowStockThreshold;
    const limit = Number.isFinite(request?.limit) ? Math.trunc(request.limit) : DEFAULT_LOW_STOCK_LIMIT;

    const rows = await this.productRepository.findLowStock(
      Math.max(0, threshold),
      Math.min(MAX_LOW_STOCK_LIMIT, Math.max(1, limit)),
    );
    return rows.map(toLowStockVariant);
  }

  /**
   * Danh mục frontend gửi -> danh sách id cần lọc. `undefined` nghĩa là không lọc theo danh mục; mảng rỗng nghĩa là
   * không khớp danh mục nào. `collection` (slug của trang /collections/{slug}) được ưu tiên; `category` / `subcategory`
   * (tên) là cách cũ, còn nhận cho link và trang quản trị chưa đổi.
   */
  private static resolveCategoryIds(
    index: CategoryIndex,
    { collection, category, subcategory }: Pick<ProductListQueryDto, 'collection' | 'category' | 'subcategory'>,
  ): string[] | undefined {
    if (collection) return index.idsUnderSlug(collection);

    const underCategory = category ? index.idsUnder(category, CATEGORY_LEVELS) : undefined;
    if (!subcategory) return underCategory;

    return index.idsUnder(subcategory, SUBCATEGORY_LEVELS, underCategory);
  }
}
