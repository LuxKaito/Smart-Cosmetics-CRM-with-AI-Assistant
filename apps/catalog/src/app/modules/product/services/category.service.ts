import { Injectable } from '@nestjs/common';
import { CategorySummaryResponseDto } from '@common/interfaces/gateway/product/product.dto';
import { CategoryRepository } from '../repositories/category.repository';
import { CategoryIndex } from '../utils/category-index';

/** Cây danh mục hiếm khi đổi và mọi truy vấn sản phẩm đều cần, nên giữ một bản trong bộ nhớ và nạp lại sau mỗi phút. */
const INDEX_TTL_MS = 60_000;

@Injectable()
export class CategoryService {
  private cached?: { index: CategoryIndex; loadedAt: number };

  constructor(private readonly categoryRepository: CategoryRepository) {}

  async getIndex(): Promise<CategoryIndex> {
    if (this.cached && Date.now() - this.cached.loadedAt < INDEX_TTL_MS) {
      return this.cached.index;
    }

    const categories = await this.categoryRepository.findAllActive();
    const index = new CategoryIndex(
      categories.map(({ id, parentId, name, level, sortOrder }) => ({ id, parentId, name, level, sortOrder })),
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
}
