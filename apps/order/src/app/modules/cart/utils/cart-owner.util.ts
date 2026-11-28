import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { CartOwnerTcp } from '@common/interfaces/tcp/cart';
import { rpcError } from '@common/utils/rpc.util';

/** Chủ giỏ sau khi đã chuẩn hoá: hoặc mã khách hàng, hoặc băm của cart_token. */
export type ResolvedCartOwner = { customerCode: string } | { tokenHash: string };

/** Cookie cart_token do BFF sinh: chuỗi hex 32–128 ký tự. */
const CART_TOKEN_PATTERN = /^[A-Fa-f0-9]{32,128}$/;

/** Database chỉ giữ băm, để lộ bảng carts cũng không dùng lại được giỏ của người khác. */
export const hashCartToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export const isCustomerOwner = (owner: ResolvedCartOwner): owner is { customerCode: string } => 'customerCode' in owner;

/** Khách đã đăng nhập luôn dùng giỏ của tài khoản, kể cả khi trình duyệt còn cookie giỏ tạm. */
export const resolveCartOwner = (owner: CartOwnerTcp | undefined | null): ResolvedCartOwner => {
  const customerCode = owner?.customerCode?.trim();
  if (customerCode) return { customerCode: customerCode.toUpperCase() };

  const token = owner?.cartToken?.trim();
  if (!token) throw rpcError(ERROR_CODE.CART_OWNER_REQUIRED, HttpStatus.BAD_REQUEST);
  if (!CART_TOKEN_PATTERN.test(token)) throw rpcError(ERROR_CODE.INVALID_CART_TOKEN, HttpStatus.BAD_REQUEST);
  return { tokenHash: hashCartToken(token) };
};

/**
 * Gộp giỏ tạm vào giỏ của tài khoản: số lượng mỗi sản phẩm là tổng hai giỏ, tối đa bằng tồn kho.
 * Sản phẩm ngừng bán hoặc hết hàng bị bỏ qua. `stockOf` trả null khi không biết tồn kho (catalog không trả lời):
 * khi đó giữ nguyên tổng, vì tồn kho còn được kiểm lại lúc thanh toán.
 */
export const mergeQuantity = (customerQuantity: number, guestQuantity: number, stock: number | null): number => {
  const total = customerQuantity + guestQuantity;
  if (stock === null) return total;
  return Math.max(0, Math.min(total, stock));
};
