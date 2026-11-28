import { RpcException } from '@nestjs/microservices';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { hashCartToken, mergeQuantity, resolveCartOwner } from './cart-owner.util';

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return ((error as RpcException).getError() as { code: string }).code;
  }
  throw new Error('Không ném lỗi');
};

describe('resolveCartOwner', () => {
  const token = 'a'.repeat(64);

  it('khách đã đăng nhập: dùng mã khách hàng, bỏ qua cart_token', () => {
    expect(resolveCartOwner({ customerCode: 'kh0001', cartToken: token })).toEqual({ customerCode: 'KH0001' });
  });

  it('khách vãng lai: dùng băm SHA-256 của cart_token, không giữ giá trị gốc', () => {
    const owner = resolveCartOwner({ cartToken: token });

    expect(owner).toEqual({ tokenHash: hashCartToken(token) });
    expect(JSON.stringify(owner)).not.toContain(token);
    expect(hashCartToken(token)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('không có chủ giỏ: CART_OWNER_REQUIRED', () => {
    expect(codeOf(() => resolveCartOwner({}))).toBe(ERROR_CODE.CART_OWNER_REQUIRED);
    expect(codeOf(() => resolveCartOwner(undefined))).toBe(ERROR_CODE.CART_OWNER_REQUIRED);
  });

  it('cart_token sai dạng: INVALID_CART_TOKEN', () => {
    expect(codeOf(() => resolveCartOwner({ cartToken: 'not-hex' }))).toBe(ERROR_CODE.INVALID_CART_TOKEN);
    expect(codeOf(() => resolveCartOwner({ cartToken: 'abc123' }))).toBe(ERROR_CODE.INVALID_CART_TOKEN);
  });
});

describe('mergeQuantity', () => {
  it('cộng hai giỏ, tối đa bằng tồn kho', () => {
    expect(mergeQuantity(1, 2, 10)).toBe(3);
    expect(mergeQuantity(4, 5, 6)).toBe(6);
  });

  it('hết hàng thì bằng 0 (dòng bị bỏ)', () => {
    expect(mergeQuantity(1, 1, 0)).toBe(0);
  });

  it('không biết tồn kho thì giữ nguyên tổng', () => {
    expect(mergeQuantity(2, 3, null)).toBe(5);
  });
});
