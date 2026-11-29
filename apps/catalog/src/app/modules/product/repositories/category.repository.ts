import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category } from '../entities/category.entity';

@Injectable()
export class CategoryRepository {
  constructor(@InjectRepository(Category) private readonly repository: Repository<Category>) {}

  /** Số sản phẩm đang bán còn hàng và tổng số đã bán theo từng danh mục (danh mục sâu nhất của sản phẩm). */
  async salesByCategory(): Promise<Map<string, { products: number; sold: number }>> {
    const rows: { category_id: string; products: number; sold: string }[] = await this.repository.query(
      `SELECT category_id, count(*)::int AS products, coalesce(sum(sold_count), 0)::bigint AS sold
         FROM products
        WHERE is_active AND stock_quantity > 0 AND category_id IS NOT NULL
        GROUP BY category_id`,
    );
    return new Map(rows.map((row) => [String(row.category_id), { products: row.products, sold: Number(row.sold) }]));
  }

  findAllActive(): Promise<Category[]> {
    return this.repository.find({
      where: { isActive: true },
      select: { id: true, parentId: true, name: true, slug: true, level: true, sortOrder: true },
    });
  }
}
