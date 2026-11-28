import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, LessThan, Repository } from 'typeorm';
import { PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { Payment, PAYMENT_RECORD_STATUS } from '../entities/payment.entity';

@Injectable()
export class PaymentRepository {
  constructor(@InjectRepository(Payment) private readonly repository: Repository<Payment>) {}

  private manager(manager?: EntityManager): EntityManager {
    return manager ?? this.repository.manager;
  }

  findByOrderId(orderId: string, manager?: EntityManager): Promise<Payment | null> {
    return this.manager(manager).findOne(Payment, { where: { orderId } });
  }

  /** Tìm thanh toán theo nội dung chuyển khoản (bằng mã đơn), KHÔNG khoá: chỉ để biết đơn nào cần khoá trước. */
  findByTransferContent(transferContent: string, manager?: EntityManager): Promise<Payment | null> {
    return this.manager(manager).findOne(Payment, { where: { transferContent: transferContent.toUpperCase() } });
  }

  /** Khoá dòng thanh toán. Luôn khoá đơn trước rồi mới khoá thanh toán, để mọi transaction khoá theo cùng thứ tự. */
  lockByOrderId(orderId: string, manager: EntityManager): Promise<Payment | null> {
    return manager.findOne(Payment, { where: { orderId }, lock: { mode: 'pessimistic_write' } });
  }

  async update(id: string, changes: Partial<Payment>, manager: EntityManager): Promise<void> {
    await manager.update(Payment, { id }, changes);
  }

  /** Thanh toán chuyển khoản đang chờ đã quá hạn; tác vụ định kỳ dùng chỉ mục (status, due_at). */
  findExpired(now: Date, limit: number): Promise<Payment[]> {
    return this.repository.find({
      where: { status: PAYMENT_RECORD_STATUS.PENDING, method: PAYMENT_METHOD.SEPAY, dueAt: LessThan(now) },
      relations: { order: true },
      order: { dueAt: 'ASC' },
      take: limit,
    });
  }
}
