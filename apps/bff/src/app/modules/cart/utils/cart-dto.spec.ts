import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { AddCartItemDto, CartItemVariantQueryDto } from '@common/interfaces/gateway/cart/cart.dto';

/** Kiểm như ValidationPipe của BFF: chuyển kiểu rồi kiểm ràng buộc; trả đường dẫn các trường lỗi (kể cả lồng nhau). */
const check = async <T extends object>(type: new () => T, body: Record<string, unknown>) => {
  const dto = plainToInstance(type, body);
  const paths = (errors: ValidationError[], prefix = ''): string[] =>
    errors.flatMap((error) => {
      const path = prefix ? `${prefix}.${error.property}` : error.property;
      return error.children?.length ? paths(error.children, path) : [path];
    });
  return { dto, fields: paths(await validate(dto)) };
};

describe('AddCartItemDto', () => {
  it('variantId tuỳ chọn, là chuỗi số', async () => {
    expect((await check(AddCartItemDto, { productId: 'SP002126', quantity: 1 })).fields).toEqual([]);
    expect((await check(AddCartItemDto, { productId: 'SP002126', variantId: '15132', quantity: 1 })).fields).toEqual(
      [],
    );
    expect((await check(AddCartItemDto, { productId: 'SP002126', variantId: '15x', quantity: 1 })).fields).toEqual([
      'variantId',
    ]);
  });
});

describe('CartItemVariantQueryDto (?variantId= của PATCH / DELETE)', () => {
  it('bỏ trống được; có thì phải là chuỗi số', async () => {
    expect((await check(CartItemVariantQueryDto, {})).fields).toEqual([]);
    expect((await check(CartItemVariantQueryDto, { variantId: '15132' })).fields).toEqual([]);
    expect((await check(CartItemVariantQueryDto, { variantId: 'abc' })).fields).toEqual(['variantId']);
  });
});
