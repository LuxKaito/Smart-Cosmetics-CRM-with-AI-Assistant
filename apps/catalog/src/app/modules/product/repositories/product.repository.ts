import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Product } from '../entities/product.entity';
import { FilterCountRow, PriceRangeRow } from '../utils/product-filters.util';
import { nameRankPattern, PRODUCT_SORT_EXPRESSIONS, ProductSort } from '../utils/product-query.util';
import {
  LOW_STOCK_VARIANTS_SQL,
  LowStockVariantRow,
  StockState,
  stockStateCondition,
  VARIANT_STOCK_STATS_SQL,
} from '../utils/stock-alert.util';

export interface ProductFilter {
  /** Chỉ lấy sản phẩm thuộc các danh mục này. Mảng rỗng nghĩa là không có danh mục nào khớp -> không có sản phẩm. */
  categoryIds?: string[];
  /** Tên thương hiệu đã viết thường (xem `parseBrandNames`): sản phẩm thuộc một trong số đó. Rỗng: không lọc. */
  brands?: string[];
  skinType?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  /** Trang quản trị: chỉ sản phẩm có ít nhất một phân loại đang bán sắp hết (`low`) / đã hết (`out`). */
  stockState?: StockState;
  /** Ngưỡng "sắp hết" của `stockState: 'low'` (`inventory.lowStockThreshold`). */
  lowStockThreshold?: number;
  /** true: chỉ sản phẩm đang bán (API công khai); false: chỉ sản phẩm đã ẩn; bỏ trống: tất cả (trang quản trị). */
  isActive?: boolean;
  /** Từ khoá đã bỏ dấu và viết thường (xem `searchTerms`). Sản phẩm phải chứa mọi từ. */
  terms: string[];
  /** true khi người dùng không tự chọn cách sắp xếp: sản phẩm có tên khớp từ khoá đứng trước (xem `nameRankPattern`). */
  rankByName?: boolean;
  sort: ProductSort;
  page: number;
  limit: number;
}

export interface ProductStats {
  total: number;
  active: number;
  hidden: number;
  /** Số PHÂN LOẠI đang bán còn 1..ngưỡng (stock-alert.util). */
  lowStock: number;
  /** Số PHÂN LOẠI đang bán đã hết hàng. */
  outOfStock: number;
  bestseller: number;
}

/**
 * Quan hệ nạp kèm mọi sản phẩm trả ra ngoài. Biến thể luôn nạp: giá theo biến thể (price_min / price_max, biến thể mặc
 * định, giá flash của biến thể được gắn suất) cần chúng ở cả danh sách; API danh sách bỏ mảng biến thể khi trả lời.
 */
const DETAIL_RELATIONS = { brand: true, skinTypes: true, images: true, variants: true } as const;

@Injectable()
export class ProductRepository {
  constructor(@InjectRepository(Product) private readonly repository: Repository<Product>) {}

  /**
   * Một trang sản phẩm và tổng số sản phẩm khớp bộ lọc.
   * Làm hai bước để phân trang đúng: (1) lọc, sắp xếp, cắt trang chỉ trên bảng `products` để lấy id;
   * (2) nạp đầy đủ các sản phẩm đó cùng thương hiệu, loại da, ảnh. Nếu join ảnh ngay ở bước 1 thì mỗi ảnh là một dòng
   * và `LIMIT` sẽ cắt sai.
   */
  async findPage(filter: ProductFilter): Promise<[Product[], number]> {
    if (filter.categoryIds && filter.categoryIds.length === 0) return [[], 0];

    const query = this.repository.createQueryBuilder('p').leftJoin('p.brand', 'b').select('p.id', 'id');

    if (filter.isActive !== undefined) {
      query.andWhere('p.isActive = :isActive', { isActive: filter.isActive });
    }

    if (filter.categoryIds) {
      query.andWhere('p.categoryId IN (:...categoryIds)', { categoryIds: filter.categoryIds });
    }
    if (filter.brands && filter.brands.length > 0) {
      query.andWhere('lower(b.name) IN (:...brands)', { brands: filter.brands });
    }
    if (filter.skinType) {
      // unaccent() là phần mở rộng của PostgreSQL, được cài sẵn trong catalog_db (docker/postgres/init).
      query.andWhere(
        `EXISTS (
          SELECT 1 FROM product_skin_types pst
          JOIN skin_types st ON st.id = pst.skin_type_id
          WHERE pst.product_id = p.id AND unaccent(lower(st.name)) LIKE unaccent(lower(:skinType))
        )`,
        { skinType: `%${filter.skinType.trim().replace(/[%_\\]/g, '')}%` },
      );
    }
    if (filter.minPrice !== undefined) {
      query.andWhere('p.salePrice >= :minPrice', { minPrice: filter.minPrice });
    }
    if (filter.maxPrice !== undefined) {
      query.andWhere('p.salePrice <= :maxPrice', { maxPrice: filter.maxPrice });
    }
    if (filter.inStock) {
      query.andWhere('p.stockQuantity > 0');
    }
    if (filter.stockState) {
      query.andWhere(stockStateCondition(filter.stockState), { lowStockThreshold: filter.lowStockThreshold ?? 0 });
    }
    filter.terms.forEach((term, index) => {
      query.andWhere(
        `unaccent(lower(concat_ws(' ', p.name, p.nameEn, b.name, p.benefits, p.code, p.sku))) LIKE :term${index}`,
        {
          [`term${index}`]: `%${term}%`,
        },
      );
    });

    const total = await query.getCount();
    if (total === 0) return [[], 0];

    const namePattern = filter.rankByName ? nameRankPattern(filter.terms) : null;
    const sortBy = PRODUCT_SORT_EXPRESSIONS[filter.sort.field];
    if (namePattern) {
      query
        .orderBy('CASE WHEN unaccent(lower(p.name)) LIKE :namePattern THEN 0 ELSE 1 END', 'ASC')
        .setParameter('namePattern', namePattern)
        .addOrderBy(sortBy, filter.sort.direction);
    } else {
      query.orderBy(sortBy, filter.sort.direction);
    }

    const rows = await query
      .addOrderBy('p.id', 'DESC')
      .offset((filter.page - 1) * filter.limit)
      .limit(filter.limit)
      .getRawMany<{ id: string }>();

    const ids = rows.map((row) => String(row.id));
    if (ids.length === 0) return [[], total];

    const products = await this.repository.find({
      where: { id: In(ids) },
      relations: DETAIL_RELATIONS,
      // Ảnh x biến thể x loại da trong một câu JOIN sẽ nhân số dòng; nạp từng quan hệ bằng câu riêng.
      relationLoadStrategy: 'query',
    });
    const position = new Map(ids.map((id, index) => [id, index]));
    products.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));

    return [products, total];
  }

  /** Một sản phẩm đang bán theo mã (SP000001), kèm biến thể và mô tả HTML. */
  async findActiveByCode(code: string): Promise<Product | null> {
    const product = await this.repository.findOne({
      where: { code: code.toUpperCase(), isActive: true },
      relations: DETAIL_RELATIONS,
    });
    return this.withDescriptionHtml(product);
  }

  /** Một sản phẩm đang bán theo slug (trang /products/{slug}), kèm biến thể và mô tả HTML. */
  async findActiveBySlug(slug: string): Promise<Product | null> {
    const product = await this.repository.findOne({
      where: { slug: slug.toLowerCase(), isActive: true },
      relations: DETAIL_RELATIONS,
    });
    return this.withDescriptionHtml(product);
  }

  /** Cột `description_html` là `select: false` (chỉ trang chi tiết cần): đọc riêng bằng một câu lệnh nhỏ. */
  private async withDescriptionHtml(product: Product | null): Promise<Product | null> {
    if (!product) return null;
    const row = await this.repository
      .createQueryBuilder('p')
      .select('p.descriptionHtml', 'html')
      .where('p.id = :id', { id: product.id })
      .getRawOne<{ html: string | null }>();
    product.descriptionHtml = row?.html ?? null;
    return product;
  }

  /** Sản phẩm theo danh sách mã, kể cả sản phẩm đã ẩn (bên gọi cần biết để báo "ngừng bán"). */
  findByCodes(codes: string[]): Promise<Product[]> {
    if (codes.length === 0) return Promise.resolve([]);
    return this.repository.find({
      where: { code: In(codes) },
      relations: { brand: true, images: true, variants: true },
      relationLoadStrategy: 'query',
    });
  }

  /**
   * Phân loại đang bán của sản phẩm đang bán còn 1..`threshold` (hết hàng tính riêng), ít hàng nhất trước; cùng số tồn
   * thì sản phẩm bán chạy hơn trước. Mỗi dòng một phân loại.
   */
  findLowStock(threshold: number, limit: number): Promise<LowStockVariantRow[]> {
    return this.repository.query(LOW_STOCK_VARIANTS_SQL, [threshold, limit]);
  }

  /** Một sản phẩm theo mã, kể cả đã ẩn (trang quản trị cần để sửa và hiện lại). */
  findByCode(code: string): Promise<Product | null> {
    return this.repository.findOne({ where: { code: code.toUpperCase() }, relations: DETAIL_RELATIONS });
  }

  /** Khoá chính của một trang sản phẩm (kể cả đã ẩn) theo khoá tăng dần, cho ai-bridge đồng bộ lại sang chatbot. */
  async findIdsAfter(afterId: string | null, limit: number): Promise<string[]> {
    const query = this.repository.createQueryBuilder('p').select('p.id', 'id').orderBy('p.id', 'ASC').limit(limit);
    if (afterId) query.where('p.id > :afterId', { afterId });
    const rows = await query.getRawMany<{ id: string }>();
    return rows.map((row) => String(row.id));
  }

  /** Khoá chính của các sản phẩm theo mã (kể cả đã ẩn). */
  async findIdsByCodes(codes: string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const rows = await this.repository.find({ select: { id: true }, where: { code: In(codes) } });
    return rows.map((row) => String(row.id));
  }

  /** Nạp đủ thương hiệu, loại da, ảnh của các sản phẩm theo khoá chính, để dựng sự kiện product-upserted. */
  findByIds(ids: string[]): Promise<Product[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.repository.find({ where: { id: In(ids) }, relations: DETAIL_RELATIONS, relationLoadStrategy: 'query' });
  }

  /**
   * Số sản phẩm đang bán của từng thương hiệu. Join trong (inner join) nên thương hiệu không còn sản phẩm đang bán
   * không có trong kết quả. Thứ tự do `toBrandOptions` sắp.
   */
  activeBrandCounts(): Promise<FilterCountRow[]> {
    return this.repository
      .createQueryBuilder('p')
      .innerJoin('p.brand', 'b')
      .where('p.isActive = true')
      .select('b.name', 'name')
      .addSelect('count(*)', 'count')
      .groupBy('b.id')
      .addGroupBy('b.name')
      .getRawMany<FilterCountRow>();
  }

  /** Giá bán thấp nhất, cao nhất của các sản phẩm đang bán (cùng cột `sale_price` mà minPrice/maxPrice lọc). */
  activePriceRange(): Promise<PriceRangeRow | undefined> {
    return this.repository
      .createQueryBuilder('p')
      .where('p.isActive = true')
      .select('min(p.salePrice)', 'min')
      .addSelect('max(p.salePrice)', 'max')
      .getRawOne<PriceRangeRow>();
  }

  /** Số sản phẩm đang bán của từng loại da, theo thứ tự khoá chính của bảng loại da (như ô chọn của form quản trị). */
  activeSkinTypeCounts(): Promise<FilterCountRow[]> {
    return this.repository
      .createQueryBuilder('p')
      .innerJoin('p.skinTypes', 'st')
      .where('p.isActive = true')
      .select('st.name', 'name')
      .addSelect('count(DISTINCT p.id)', 'count')
      .groupBy('st.id')
      .addGroupBy('st.name')
      .orderBy('st.id', 'ASC')
      .getRawMany<FilterCountRow>();
  }

  /** Số liệu tổng của trang quản trị sản phẩm, tính trong một câu lệnh. */
  async stats(lowStockThreshold: number, bestsellerMinSold: number): Promise<ProductStats> {
    const row = await this.repository
      .createQueryBuilder('p')
      .select('count(*)', 'total')
      .addSelect('count(*) FILTER (WHERE p.isActive)', 'active')
      .addSelect('count(*) FILTER (WHERE NOT p.isActive)', 'hidden')
      .addSelect('count(*) FILTER (WHERE p.isActive AND p.soldCount >= :best)', 'bestseller')
      .setParameters({ best: bestsellerMinSold })
      .getRawOne<Record<'total' | 'active' | 'hidden' | 'bestseller', string>>();
    const [variants] = ((await this.repository.query(VARIANT_STOCK_STATS_SQL, [lowStockThreshold])) ?? []) as {
      low_stock: string;
      out_of_stock: string;
    }[];

    return {
      total: Number(row?.total ?? 0),
      active: Number(row?.active ?? 0),
      hidden: Number(row?.hidden ?? 0),
      lowStock: Number(variants?.low_stock ?? 0),
      outOfStock: Number(variants?.out_of_stock ?? 0),
      bestseller: Number(row?.bestseller ?? 0),
    };
  }
}
