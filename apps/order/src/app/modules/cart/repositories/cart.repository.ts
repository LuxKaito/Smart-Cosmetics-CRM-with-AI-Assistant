import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, FindOptionsWhere, Repository } from 'typeorm';
import { CartItem } from '../entities/cart-item.entity';
import { CART_STATUS, Cart } from '../entities/cart.entity';
import { isCustomerOwner, ResolvedCartOwner } from '../utils/cart-owner.util';

const activeWhere = (owner: ResolvedCartOwner): FindOptionsWhere<Cart> =>
  isCustomerOwner(owner)
    ? { customerCode: owner.customerCode, status: CART_STATUS.ACTIVE }
    : { cartTokenHash: owner.tokenHash, status: CART_STATUS.ACTIVE };

/** Mọi hàm nhận `manager` để chạy được bên trong transaction của bên gọi; bỏ trống thì chạy ngoài transaction. */
@Injectable()
export class CartRepository {
  constructor(@InjectRepository(Cart) private readonly repository: Repository<Cart>) {}

  private manager(manager?: EntityManager): EntityManager {
    return manager ?? this.repository.manager;
  }

  /** Giỏ đang hoạt động của một chủ, kèm các dòng theo thứ tự thêm vào. */
  findActive(owner: ResolvedCartOwner, manager?: EntityManager): Promise<Cart | null> {
    return this.manager(manager).findOne(Cart, {
      where: activeWhere(owner),
      relations: { items: true },
      order: { items: { id: 'ASC' } },
    });
  }

  /**
   * Khoá dòng giỏ đang hoạt động (SELECT ... FOR UPDATE) để hai request cùng sửa một giỏ chạy lần lượt.
   * Không nạp kèm các dòng hàng: PostgreSQL không cho FOR UPDATE trên phía có thể null của LEFT JOIN.
   */
  lockActive(owner: ResolvedCartOwner, manager: EntityManager): Promise<Cart | null> {
    return manager.findOne(Cart, { where: activeWhere(owner), lock: { mode: 'pessimistic_write' } });
  }

  /** Khoá một giỏ theo khoá chính, bất kể trạng thái; bên gọi tự kiểm trạng thái sau khi có khoá. */
  lockById(cartId: string, manager: EntityManager): Promise<Cart | null> {
    return manager.findOne(Cart, { where: { id: cartId }, lock: { mode: 'pessimistic_write' } });
  }

  /**
   * Lấy giỏ đang hoạt động và khoá nó; chưa có thì tạo. Hai request tạo cùng lúc: chỉ mục duy nhất có điều kiện
   * chặn dòng thứ hai, `ON CONFLICT DO NOTHING` giữ cho transaction không bị hỏng, rồi cả hai cùng đọc lại một dòng.
   */
  async lockOrCreateActive(owner: ResolvedCartOwner, expiresAt: Date | null, manager: EntityManager): Promise<Cart> {
    const existing = await this.lockActive(owner, manager);
    if (existing) return existing;

    await manager
      .createQueryBuilder()
      .insert()
      .into(Cart)
      .values({
        customerCode: isCustomerOwner(owner) ? owner.customerCode : null,
        cartTokenHash: isCustomerOwner(owner) ? null : owner.tokenHash,
        status: CART_STATUS.ACTIVE,
        expiresAt,
      })
      .orIgnore()
      .execute();

    const created = await this.lockActive(owner, manager);
    if (!created) throw new Error('Không tạo được giỏ hàng');
    return created;
  }

  findItems(cartId: string, manager?: EntityManager): Promise<CartItem[]> {
    return this.manager(manager).find(CartItem, { where: { cartId }, order: { id: 'ASC' } });
  }

  /** Mọi dòng của một sản phẩm trong giỏ (mỗi biến thể một dòng), theo thứ tự thêm vào. */
  findProductItems(cartId: string, productCode: string, manager: EntityManager): Promise<CartItem[]> {
    return manager.find(CartItem, { where: { cartId, productCode }, order: { id: 'ASC' } });
  }

  async saveItem(
    item: Partial<CartItem> & Pick<CartItem, 'cartId' | 'productCode'>,
    manager: EntityManager,
  ): Promise<void> {
    await manager.save(CartItem, manager.create(CartItem, item));
  }

  async deleteItemById(id: string, manager: EntityManager): Promise<void> {
    await manager.delete(CartItem, { id });
  }

  async deleteItems(cartId: string, manager: EntityManager): Promise<void> {
    await manager.delete(CartItem, { cartId });
  }

  /** Ghi lại giỏ vừa được dùng (cập nhật updated_at) và gia hạn giỏ tạm. */
  async touch(cart: Cart, expiresAt: Date | null, manager: EntityManager): Promise<void> {
    // TypeORM tự đặt updated_at = now() cho mọi câu UPDATE của entity có @UpdateDateColumn.
    await manager.update(Cart, { id: cart.id }, { expiresAt });
  }

  async setStatus(cartId: string, status: CART_STATUS, manager?: EntityManager): Promise<void> {
    await this.manager(manager).update(Cart, { id: cartId }, { status });
  }
}
