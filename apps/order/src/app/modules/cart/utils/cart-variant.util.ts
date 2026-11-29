import { HttpStatus } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  FlashSaleSnapshot,
  ProductSnapshotTcpResponse,
  VariantSnapshot,
} from '@common/interfaces/tcp/contracts/catalog.contract';
import { rpcError } from '@common/utils/rpc.util';

/** Giá, tồn kho, ảnh, flash của một dòng: của biến thể, hoặc của sản phẩm khi sản phẩm không có biến thể (dữ liệu cũ). */
export interface LinePricing {
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  imageUrl: string | null;
  flashSale: FlashSaleSnapshot | null;
}

/** Biến thể mặc định của ảnh chụp: `defaultVariantId`, không có thì biến thể đầu (catalog đã sắp theo id). */
export const defaultVariantIdOf = (product: ProductSnapshotTcpResponse | null | undefined): string | null =>
  product?.defaultVariantId ?? product?.variants?.[0]?.variantId ?? null;

/**
 * Biến thể của một dòng giỏ / đơn:
 * - `variantId` có: đúng biến thể đó, `undefined` khi catalog không còn biến thể này (đã bị xoá);
 * - `variantId` trống (dòng cũ): biến thể mặc định;
 * - sản phẩm không có biến thể: `null` (tính theo sản phẩm).
 */
export const pickVariant = (
  product: ProductSnapshotTcpResponse,
  variantId: string | null | undefined,
): VariantSnapshot | null | undefined => {
  const variants = product.variants ?? [];
  if (variants.length === 0) return null;
  const wanted = variantId ? String(variantId) : defaultVariantIdOf(product);
  return variants.find((variant) => variant.variantId === wanted);
};

/**
 * Biến thể bán được: catalog để "Đang bán" (`isSellable`, đã gồm điều kiện giá > 0) và giá > 0. Catalog cũ chưa gửi
 * `isSellable` thì chỉ xét giá. Giỏ hàng (thêm, sửa) và tính tiền / đặt hàng dùng cùng quy tắc này.
 */
export const isSellableSnapshot = (variant: VariantSnapshot): boolean =>
  variant.isSellable !== false && variant.salePrice > 0;

/**
 * Biến thể khi THÊM vào giỏ: sản phẩm nhiều biến thể bắt buộc chọn (400 VARIANT_REQUIRED); biến thể không thuộc sản
 * phẩm hoặc không bán (hàng tặng, tester, giá 0) thì 400 VARIANT_INVALID; sản phẩm một biến thể bỏ trống được.
 */
export const requireVariant = (
  product: ProductSnapshotTcpResponse,
  variantId: string | null | undefined,
): VariantSnapshot | null => {
  const variants = product.variants ?? [];
  if (variants.length === 0) return null;
  if (!variantId && variants.length > 1) {
    throw rpcError(ERROR_CODE.VARIANT_REQUIRED, HttpStatus.BAD_REQUEST, {
      productId: product.code,
      variants: variants.map((variant) => ({ variant_id: variant.variantId, variant_title: variant.title })),
    });
  }
  const variant = pickVariant(product, variantId);
  if (!variant || !isSellableSnapshot(variant)) {
    throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
      productId: product.code,
      variantId: variantId ?? null,
    });
  }
  return variant;
};

export const linePricing = (product: ProductSnapshotTcpResponse, variant: VariantSnapshot | null): LinePricing =>
  variant
    ? {
        salePrice: variant.salePrice,
        originalPrice: variant.originalPrice,
        stockQuantity: variant.stockQuantity,
        imageUrl: variant.imageUrl ?? product.imageUrl,
        flashSale: variant.flashSale ?? null,
      }
    : {
        salePrice: product.salePrice,
        originalPrice: product.originalPrice,
        stockQuantity: product.stockQuantity,
        imageUrl: product.imageUrl,
        flashSale: product.flashSale ?? null,
      };

/**
 * Dòng giỏ của một sản phẩm ứng với biến thể cần tìm. Dòng cũ chưa mang biến thể (`variantId` null) được coi là dòng
 * của biến thể mặc định. Bỏ trống `variantId` (frontend cũ) mà giỏ chỉ có một dòng của sản phẩm thì là dòng đó.
 *
 * @param defaultVariantId biến thể mặc định; null khi không biết (catalog không trả lời)
 */
export const findCartLine = <T extends { variantId: string | null }>(
  rows: readonly T[],
  variantId: string | null | undefined,
  defaultVariantId: string | null,
): T | undefined => {
  const wanted = variantId ? String(variantId) : defaultVariantId;
  if (wanted) {
    const exact = rows.find((row) => row.variantId !== null && String(row.variantId) === wanted);
    if (exact) return exact;
    if (wanted === defaultVariantId) {
      const legacy = rows.find((row) => row.variantId === null);
      if (legacy) return legacy;
    }
  }
  if (!variantId && rows.length === 1) return rows[0];
  return undefined;
};
