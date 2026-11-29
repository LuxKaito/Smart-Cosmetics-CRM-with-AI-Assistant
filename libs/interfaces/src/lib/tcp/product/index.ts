import {
  AdminProductDeleteResponseDto,
  AdminProductListQueryDto,
  AdminProductListResponseDto,
  AdminProductOptionsResponseDto,
  AdminProductPayloadDto,
  AdminProductResponseDto,
  AdminProductStockDto,
  AdminProductUpdateDto,
} from '../../gateway/admin-product/admin-product.dto';
import {
  CategorySummaryResponseDto,
  CollectionResponseDto,
  ProductDetailResponseDto,
  ProductFiltersResponseDto,
  ProductListQueryDto,
  ProductListResponseDto,
} from '../../gateway/product/product.dto';
import { ProductSnapshotTcpResponse } from '../contracts/catalog.contract';

// Hợp đồng TCP giữa BFF và catalog. Luôn là DTO, không bao giờ là entity của catalog.
export type ProductListTcpRequest = ProductListQueryDto;
export type ProductListTcpResponse = ProductListResponseDto;

/** Mã sản phẩm (SP000001) hoặc slug. */
export type ProductDetailTcpRequest = string;
export type ProductDetailTcpResponse = ProductDetailResponseDto;

export type CategorySummaryTcpResponse = CategorySummaryResponseDto;

/** Slug danh mục, hoặc `all`. */
export type CollectionGetTcpRequest = string;
export type CollectionGetTcpResponse = CollectionResponseDto;

export type ProductFiltersTcpResponse = ProductFiltersResponseDto;

/**
 * Phần tử catalog.product.get_by_codes thực sự trả về: đúng `ProductSnapshotTcpResponse` của hợp đồng, thêm `slug` để
 * bên gọi dựng đường dẫn tới trang sản phẩm. Bên gọi dùng kiểu của hợp đồng vẫn đúng (trường thêm không làm hỏng gì).
 */
export interface CatalogProductSnapshotTcpResponse extends ProductSnapshotTcpResponse {
  slug: string;
}

// ---------- Quản trị sản phẩm (BFF admin-product -> catalog) ----------

export type AdminProductListTcpRequest = AdminProductListQueryDto;
export type AdminProductListTcpResponse = AdminProductListResponseDto;

/** Mã sản phẩm (SP000001); tìm cả sản phẩm đã ẩn. */
export type AdminProductGetOneTcpRequest = string;
export type AdminProductTcpResponse = AdminProductResponseDto;

export type AdminProductCreateTcpRequest = AdminProductPayloadDto;

export interface AdminProductUpdateTcpRequest {
  code: string;
  payload: AdminProductUpdateDto;
}

/** Mã sản phẩm cần ẩn. */
export type AdminProductDeleteTcpRequest = string;
export type AdminProductDeleteTcpResponse = AdminProductDeleteResponseDto;

export interface AdminProductUpdateStockTcpRequest extends AdminProductStockDto {
  code: string;
}

export type AdminProductOptionsTcpResponse = AdminProductOptionsResponseDto;
