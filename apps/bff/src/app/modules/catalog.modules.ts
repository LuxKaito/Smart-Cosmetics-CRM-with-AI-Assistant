import { Type } from '@nestjs/common';
import { AdminProductModule } from './admin-product/admin-product.module';
import { ContentModule } from './content/content.module';
import { ReviewModule } from './review/review.module';

/** Các module BFF của nhóm catalog: admin-product, review, content. Thêm module mới của nhóm vào mảng này; không sửa app.module.ts. */
export const CATALOG_MODULES: Type[] = [AdminProductModule, ReviewModule, ContentModule];
