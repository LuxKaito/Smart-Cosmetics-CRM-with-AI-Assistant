import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  CartAddItemTcpRequest,
  CartOwnerTcp,
  CartRemoveItemTcpRequest,
  CartTcpResponse,
  CartUpdateItemTcpRequest,
} from '@common/interfaces/tcp/cart';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { MergeCartTcpRequest, MergeCartTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { CatalogGateway } from '../../integration/services/catalog.gateway';
import { isServiceUnavailable } from '../../integration/utils/remote-call.util';
import { CART_STATUS, Cart } from '../entities/cart.entity';
import { toCartDto } from '../mappers/cart.mapper';
import { CartRepository } from '../repositories/cart.repository';
import { isCustomerOwner, mergeQuantity, resolveCartOwner, ResolvedCartOwner } from '../utils/cart-owner.util';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);
  private readonly guestCartTtlDays: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cartRepository: CartRepository,
    private readonly catalogGateway: CatalogGateway,
    configService: ConfigService,
  ) {
    this.guestCartTtlDays = configService.get<number>('ORDER_CONFIG.GUEST_CART_TTL_DAYS') ?? 30;
  }

  async getCart(ownerInput: CartOwnerTcp, processId?: string): Promise<CartTcpResponse> {
    return this.view(resolveCartOwner(ownerInput), processId);
  }

  /** Thêm sản phẩm; đã có trong giỏ thì cộng dồn. Tổng số lượng không vượt tồn kho hiện tại. */
  async addItem(request: CartAddItemTcpRequest, processId?: string): Promise<CartTcpResponse> {
    const owner = resolveCartOwner(request.owner);
    const product = await this.requireSellableProduct(request.productCode, processId);

    await runInTransaction(this.dataSource, async (manager) => {
      const cart = await this.cartRepository.lockOrCreateActive(owner, this.expiryFor(owner), manager);
      const existing = await this.cartRepository.findItem(cart.id, product.code, manager);
      const quantity = (existing?.quantity ?? 0) + request.quantity;
      this.assertWithinStock(product, quantity, existing?.quantity ?? 0);

      await this.cartRepository.saveItem(
        { ...existing, cartId: cart.id, ...this.snapshotOf(product), quantity },
        manager,
      );
      await this.cartRepository.touch(cart, this.expiryFor(owner), manager);
    });

    return this.view(owner, processId);
  }

  /** Đặt lại số lượng của một dòng đã có trong giỏ. */
  async updateItem(request: CartUpdateItemTcpRequest, processId?: string): Promise<CartTcpResponse> {
    const owner = resolveCartOwner(request.owner);
    const product = await this.requireSellableProduct(request.productCode, processId);

    await runInTransaction(this.dataSource, async (manager) => {
      const cart = await this.cartRepository.lockActive(owner, manager);
      const existing = cart ? await this.cartRepository.findItem(cart.id, product.code, manager) : null;
      if (!cart || !existing) throw rpcError(ERROR_CODE.CART_ITEM_NOT_FOUND, HttpStatus.NOT_FOUND);
      this.assertWithinStock(product, request.quantity, 0);

      await this.cartRepository.saveItem(
        { ...existing, cartId: cart.id, ...this.snapshotOf(product), quantity: request.quantity },
        manager,
      );
      await this.cartRepository.touch(cart, this.expiryFor(owner), manager);
    });

    return this.view(owner, processId);
  }

  async removeItem(request: CartRemoveItemTcpRequest, processId?: string): Promise<CartTcpResponse> {
    const owner = resolveCartOwner(request.owner);
    const productCode = request.productCode.toUpperCase();

    await runInTransaction(this.dataSource, async (manager) => {
      const cart = await this.cartRepository.lockActive(owner, manager);
      const removed = cart ? await this.cartRepository.deleteItem(cart.id, productCode, manager) : 0;
      if (!cart || removed === 0) throw rpcError(ERROR_CODE.CART_ITEM_NOT_FOUND, HttpStatus.NOT_FOUND);
      await this.cartRepository.touch(cart, this.expiryFor(owner), manager);
    });

    return this.view(owner, processId);
  }

  async clear(ownerInput: CartOwnerTcp, processId?: string): Promise<CartTcpResponse> {
    const owner = resolveCartOwner(ownerInput);

    await runInTransaction(this.dataSource, async (manager) => {
      const cart = await this.cartRepository.lockActive(owner, manager);
      if (!cart) return;
      await this.cartRepository.deleteItems(cart.id, manager);
      await this.cartRepository.touch(cart, this.expiryFor(owner), manager);
    });

    return this.view(owner, processId);
  }

  /**
   * Gộp giỏ tạm vào giỏ của tài khoản khi khách đăng nhập (mục 6.4 của thiết kế), trong một transaction.
   * Gọi lặp không gây sai: giỏ tạm đã chuyển `converted` nên lần sau không còn gì để gộp.
   */
  async merge(request: MergeCartTcpRequest, processId?: string): Promise<MergeCartTcpResponse> {
    const customerOwner = resolveCartOwner({ customerCode: request.customerCode });
    const guestOwner = resolveCartOwner({ cartToken: request.cartToken });

    const guestCart = await this.findUsable(guestOwner);
    if (!guestCart || guestCart.items.length === 0) {
      if (guestCart) await this.cartRepository.setStatus(guestCart.id, CART_STATUS.CONVERTED);
      return { merged: false };
    }

    // Đăng nhập không được hỏng vì catalog không trả lời: khi đó vẫn gộp, tồn kho được kiểm lại lúc thanh toán.
    const products = await this.currentProducts(
      guestCart.items.map((item) => item.productCode),
      processId,
    );

    return runInTransaction(this.dataSource, async (manager) => {
      // Khoá lại giỏ tạm bên trong transaction: request đăng nhập thứ hai cùng lúc sẽ thấy nó đã `converted`.
      const lockedGuest = await this.cartRepository.lockActive(guestOwner, manager);
      if (!lockedGuest) return { merged: false };

      const guestItems = await this.cartRepository.findItems(lockedGuest.id, manager);
      const customerCart = await this.cartRepository.lockOrCreateActive(customerOwner, null, manager);

      for (const guestItem of guestItems) {
        const product = products?.get(guestItem.productCode);
        // Catalog trả lời mà không có mã này, hoặc sản phẩm đã ngừng bán: bỏ qua dòng.
        if (products && (!product || !product.isActive)) continue;

        const existing = await this.cartRepository.findItem(customerCart.id, guestItem.productCode, manager);
        const quantity = mergeQuantity(
          existing?.quantity ?? 0,
          guestItem.quantity,
          product ? product.stockQuantity : null,
        );
        if (quantity <= 0) continue;

        const snapshot = product
          ? this.snapshotOf(product)
          : {
              productCode: guestItem.productCode,
              priceSnapshot: guestItem.priceSnapshot,
              nameSnapshot: guestItem.nameSnapshot,
              imageSnapshot: guestItem.imageSnapshot,
            };
        await this.cartRepository.saveItem({ ...existing, cartId: customerCart.id, ...snapshot, quantity }, manager);
      }

      await this.cartRepository.setStatus(lockedGuest.id, CART_STATUS.CONVERTED, manager);
      await this.cartRepository.touch(customerCart, null, manager);
      return { merged: true };
    });
  }

  /** Giỏ đang hoạt động của khách đã đăng nhập, dùng cho tóm tắt thanh toán và đặt hàng. */
  findCustomerCart(customerCode: string, manager?: EntityManager): Promise<Cart | null> {
    return this.cartRepository.findActive({ customerCode }, manager);
  }

  private async view(owner: ResolvedCartOwner, processId?: string): Promise<CartTcpResponse> {
    const cart = await this.findUsable(owner);
    const products = cart?.items.length
      ? await this.currentProducts(
          cart.items.map((item) => item.productCode),
          processId,
        )
      : new Map<string, ProductSnapshotTcpResponse>();
    return { cart: toCartDto(cart, products) };
  }

  /** Giỏ đang hoạt động; giỏ tạm quá hạn bị đánh dấu `abandoned` và coi như không có. */
  private async findUsable(owner: ResolvedCartOwner): Promise<Cart | null> {
    const cart = await this.cartRepository.findActive(owner);
    if (cart && !isCustomerOwner(owner) && cart.expiresAt && cart.expiresAt.getTime() < Date.now()) {
      await this.cartRepository.setStatus(cart.id, CART_STATUS.ABANDONED);
      return null;
    }
    return cart;
  }

  /** Thông tin hiện tại từ catalog; null khi catalog không trả lời (chỉ dùng cho việc XEM và GỘP giỏ). */
  private async currentProducts(
    codes: string[],
    processId?: string,
  ): Promise<Map<string, ProductSnapshotTcpResponse> | null> {
    try {
      return await this.catalogGateway.getProducts(codes, processId);
    } catch (error) {
      if (!isServiceUnavailable(error)) throw error;
      this.logger.warn('Catalog không trả lời; giỏ hàng tạm dùng số liệu đã chụp');
      return null;
    }
  }

  /** Thêm và sửa số lượng bắt buộc phải hỏi được catalog: giá và tồn kho không lấy từ nơi nào khác. */
  private async requireSellableProduct(productCode: string, processId?: string): Promise<ProductSnapshotTcpResponse> {
    const code = productCode.trim().toUpperCase();
    const product = (await this.catalogGateway.getProducts([code], processId)).get(code);
    if (!product) throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND, { productCode: code });
    if (!product.isActive) throw rpcError(ERROR_CODE.PRODUCT_INACTIVE, HttpStatus.BAD_REQUEST, { productCode: code });
    return product;
  }

  private assertWithinStock(product: ProductSnapshotTcpResponse, quantity: number, inCart: number): void {
    if (quantity > product.stockQuantity) {
      throw rpcError(ERROR_CODE.QUANTITY_EXCEEDS_STOCK, HttpStatus.BAD_REQUEST, {
        productCode: product.code,
        available: product.stockQuantity,
        inCart,
      });
    }
  }

  private snapshotOf(product: ProductSnapshotTcpResponse) {
    return {
      productCode: product.code,
      priceSnapshot: product.salePrice,
      nameSnapshot: product.name,
      imageSnapshot: product.imageUrl,
    };
  }

  private expiryFor(owner: ResolvedCartOwner): Date | null {
    return isCustomerOwner(owner) ? null : new Date(Date.now() + this.guestCartTtlDays * DAY_MS);
  }
}
