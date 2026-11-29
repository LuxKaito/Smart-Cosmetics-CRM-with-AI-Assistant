import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { CategorySummaryResponseDto, CollectionResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { rpcError } from '@common/utils/rpc.util';
import { CategoryRepository } from '../repositories/category.repository';
import { CategoryIndex } from '../utils/category-index';

/** Cây danh mục hiếm khi đổi và mọi truy vấn sản phẩm đều cần, nên giữ một bản trong bộ nhớ và nạp lại sau mỗi phút. */
const INDEX_TTL_MS = 60_000;
/** Số đã bán thay đổi chậm: tab "loại bán chạy" tính lại sau mỗi 5 phút. */
const SALES_TTL_MS = 5 * 60_000;

@Injectable()
export class CategoryService {
  private cached?: { index: CategoryIndex; loadedAt: number };
  private sales?: { value: Map<string, { products: number; sold: number }>; loadedAt: number };

  constructor(private readonly categoryRepository: CategoryRepository) {}

  async getIndex(): Promise<CategoryIndex> {
    if (this.cached && Date.now() - this.cached.loadedAt < INDEX_TTL_MS) {
      return this.cached.index;
    }

    const categories = await this.categoryRepository.findAllActive();
    const index = new CategoryIndex(
      categories.map(({ id, parentId, name, slug, level, sortOrder }) => ({
        id,
        parentId,
        name,
        slug,
        level,
        sortOrder,
      })),
    );
    this.cached = { index, loadedAt: Date.now() };
    return index;
  }

  /** Bỏ bản trong bộ nhớ sau khi trang quản trị tạo danh mục mới, để lần đọc kế tiếp thấy ngay. */
  invalidate(): void {
    this.cached = undefined;
  }

  async getSummary(): Promise<CategorySummaryResponseDto> {
    return (await this.getIndex()).summary();
  }

  /** Trang danh mục theo slug (`all` = tất cả sản phẩm); không có thì 404 COLLECTION_NOT_FOUND. */
  async getCollection(slug: string): Promise<CollectionResponseDto> {
    const index = await this.getIndex();
    const collection = index.collection(typeof slug === 'string' ? slug : '');
    if (!collection) throw rpcError(ERROR_CODE.COLLECTION_NOT_FOUND, HttpStatus.NOT_FOUND);
    return { ...collection, popular_types: index.popularTypes(collection.slug, await this.getSales()) };
  }

  private async getSales(): Promise<Map<string, { products: number; sold: number }>> {
    if (!this.sales || Date.now() - this.sales.loadedAt >= SALES_TTL_MS) {
      this.sales = { value: await this.categoryRepository.salesByCategory(), loadedAt: Date.now() };
    }
    return this.sales.value;
  }
}
