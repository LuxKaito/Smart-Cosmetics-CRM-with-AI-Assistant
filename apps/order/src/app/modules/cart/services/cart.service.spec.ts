import { RpcException } from '@nestjs/microservices';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { CartItem } from '../entities/cart-item.entity';
import { CART_STATUS } from '../entities/cart.entity';
import { CartService } from './cart.service';

// @nestjs/typeorm chỉ phát hành dạng ESM nên Jest (CommonJS) không nạp được; test tự truyền phụ thuộc giả.
jest.mock('@nestjs/typeorm', () => ({
  InjectRepository: () => () => undefined,
  InjectDataSource: () => () => undefined,
}));
jest.mock('../repositories/cart.repository', () => ({ CartRepository: class {} }));
jest.mock('../../integration/services/catalog.gateway', () => ({ CatalogGateway: class {} }));

// SP002126: 15ml (15131, mặc định) 170.000đ còn 4; 50ml (15132) 354.000đ còn 68.
const cocoon = (): ProductSnapshotTcpResponse => ({
  code: 'SP002126',
  slug: 'cocoon',
  name: 'Sữa chống nắng bí đao',
  brand: 'Cocoon',
  imageUrl: 'p.jpg',
  salePrice: 170_000,
  originalPrice: 210_000,
  stockQuantity: 72,
  isActive: true,
  flashSale: null,
  defaultVariantId: '15131',
  variants: [
    {
      variantId: '15131',
      title: '15ml',
      sku: null,
      salePrice: 170_000,
      originalPrice: 210_000,
      stockQuantity: 4,
      imageUrl: null,
      flashSale: null,
    },
    {
      variantId: '15132',
      title: '50ml',
      sku: null,
      salePrice: 354_000,
      originalPrice: 395_000,
      stockQuantity: 68,
      imageUrl: null,
      flashSale: null,
    },
  ],
});

const errorPayload = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcException) return error.getError();
    throw error;
  }
  throw new Error('Không ném lỗi');
};

/** Giỏ giả trong bộ nhớ: `rows` là các dòng của giỏ khách (id 7) và giỏ tạm (id 8). */
const setup = (rows: Partial<CartItem>[] = [], products = new Map([['SP002126', cocoon()]])) => {
  const items: Partial<CartItem>[] = rows.map((row, index) => ({ id: String(index + 1), ...row }));
  const repository = {
    lockOrCreateActive: jest.fn(async (owner: { customerCode?: string }) => ({ id: owner.customerCode ? '7' : '8' })),
    lockActive: jest.fn(async (owner: { customerCode?: string }) => ({ id: owner.customerCode ? '7' : '8' })),
    findProductItems: jest.fn(async (cartId: string, productCode: string) =>
      items.filter((row) => row.cartId === cartId && row.productCode === productCode),
    ),
    findItems: jest.fn(async (cartId: string) => items.filter((row) => row.cartId === cartId)),
    saveItem: jest.fn(async (row: Partial<CartItem>) => {
      const existing = row.id ? items.find((candidate) => candidate.id === row.id) : undefined;
      if (existing) Object.assign(existing, row);
      else items.push({ ...row, id: String(items.length + 1) });
    }),
    deleteItemById: jest.fn(async (id: string) => {
      const index = items.findIndex((row) => row.id === id);
      if (index >= 0) items.splice(index, 1);
    }),
    touch: jest.fn(),
    setStatus: jest.fn(),
    findActive: jest.fn(async (owner: { customerCode?: string }) => {
      const id = owner.customerCode ? '7' : '8';
      return { id, status: CART_STATUS.ACTIVE, expiresAt: null, items: items.filter((row) => row.cartId === id) };
    }),
  };
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
    manager: {},
  };
  const catalog = { getProducts: jest.fn(async () => products) };
  const service = new CartService(
    { createQueryRunner: () => queryRunner } as never,
    repository as never,
    catalog as never,
    { get: () => 30 } as never,
  );
  return { service, repository, items, catalog };
};

const owner = { customerCode: 'KH0001' };

describe('CartService: biến thể là đơn vị bán', () => {
  it('thêm hai biến thể của cùng sản phẩm: hai dòng giỏ, mỗi dòng mang variantId, tên và giá của biến thể', async () => {
    const { service, items } = setup();

    await service.addItem({ owner, productCode: 'SP002126', variantId: '15132', quantity: 1 });
    const view = await service.addItem({ owner, productCode: 'sp002126', variantId: '15131', quantity: 2 });

    expect(items.map((row) => [row.variantId, row.variantTitleSnapshot, row.priceSnapshot, row.quantity])).toEqual([
      ['15132', '50ml', 354_000, 1],
      ['15131', '15ml', 170_000, 2],
    ]);
    expect(view.cart.items.map((line) => line.selectedVariant?.variant_id)).toEqual(['15132', '15131']);
  });

  it('thêm lại cùng biến thể thì cộng dồn; dòng cũ chưa mang biến thể được coi là biến thể mặc định', async () => {
    const { service, items } = setup([{ cartId: '7', productCode: 'SP002126', variantId: null, quantity: 1 }]);

    await service.addItem({ owner, productCode: 'SP002126', variantId: '15131', quantity: 1 });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ variantId: '15131', variantTitleSnapshot: '15ml', quantity: 2 });
  });

  it('sản phẩm nhiều biến thể mà thiếu variantId: 400 VARIANT_REQUIRED; variantId lạ: 400 VARIANT_INVALID', async () => {
    const { service, items } = setup();

    await expect(errorPayload(service.addItem({ owner, productCode: 'SP002126', quantity: 1 }))).resolves.toMatchObject(
      {
        code: 'VARIANT_REQUIRED',
        statusCode: 400,
      },
    );
    await expect(
      errorPayload(service.addItem({ owner, productCode: 'SP002126', variantId: '1', quantity: 1 })),
    ).resolves.toMatchObject({ code: 'VARIANT_INVALID', statusCode: 400 });
    expect(items).toHaveLength(0);
  });

  it('vượt tồn kho của BIẾN THỂ (15ml còn 4): QUANTITY_EXCEEDS_STOCK kèm variantId', async () => {
    const { service } = setup();

    await expect(
      errorPayload(service.addItem({ owner, productCode: 'SP002126', variantId: '15131', quantity: 5 })),
    ).resolves.toMatchObject({ code: 'QUANTITY_EXCEEDS_STOCK', details: { variantId: '15131', available: 4 } });
  });

  it('sửa số lượng, xoá dòng theo productId + variantId; bỏ trống variantId = biến thể mặc định', async () => {
    const { service, items } = setup([
      { cartId: '7', productCode: 'SP002126', variantId: '15131', quantity: 1 },
      { cartId: '7', productCode: 'SP002126', variantId: '15132', quantity: 1 },
    ]);

    await service.updateItem({ owner, productCode: 'SP002126', variantId: '15132', quantity: 3 });
    await service.updateItem({ owner, productCode: 'SP002126', quantity: 2 });
    expect(items.map((row) => [row.variantId, row.quantity])).toEqual([
      ['15131', 2],
      ['15132', 3],
    ]);

    await service.removeItem({ owner, productCode: 'SP002126', variantId: '15132' });
    expect(items.map((row) => row.variantId)).toEqual(['15131']);
    await service.removeItem({ owner, productCode: 'SP002126' });
    expect(items).toHaveLength(0);
  });

  it('gộp giỏ khách vãng lai giữ biến thể: dòng cùng biến thể cộng dồn, biến thể khác thành dòng riêng', async () => {
    const { service, items } = setup([
      {
        cartId: '8',
        productCode: 'SP002126',
        variantId: '15132',
        quantity: 1,
        priceSnapshot: 354_000,
        nameSnapshot: 'x',
      },
      { cartId: '8', productCode: 'SP002126', variantId: null, quantity: 1, priceSnapshot: 170_000, nameSnapshot: 'x' },
      {
        cartId: '7',
        productCode: 'SP002126',
        variantId: '15132',
        quantity: 2,
        priceSnapshot: 354_000,
        nameSnapshot: 'x',
      },
    ]);

    await service.merge({ customerCode: 'KH0001', cartToken: 'a'.repeat(43) });

    const customerLines = items.filter((row) => row.cartId === '7');
    expect(customerLines.map((row) => [row.variantId, row.quantity])).toEqual([
      ['15132', 3],
      ['15131', 1],
    ]);
  });
});
