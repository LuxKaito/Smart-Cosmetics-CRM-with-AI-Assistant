import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, EntityManager, In, IsNull, Repository } from 'typeorm';
import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { ReconcileListFilter } from '@common/interfaces/gateway/payment/payment.dto';
import { BankTransfer } from '../entities/bank-transfer.entity';

/** Khoản đã ghi vào đơn mà còn lệch tiền; phần phải hoàn (nếu có) được hoàn cùng đơn bằng nút "Đã hoàn tiền". */
const MATCHED_ISSUES_REFUNDED_AT_ORDER = ['UNDERPAID', 'OVERPAID'] as const;

/** Người, giờ, ghi chú xử lý một khoản chuyển. */
export interface TransferResolution {
  resolvedBy: string;
  resolvedNote: string | null;
  resolvedAt: Date;
}

@Injectable()
export class BankTransferRepository {
  constructor(@InjectRepository(BankTransfer) private readonly repository: Repository<BankTransfer>) {}

  /**
   * Chèn bản tin, dựa vào ràng buộc duy nhất của `sepay_id` để chống ghi trùng: SePay gửi lại cùng một giao dịch thì
   * `ON CONFLICT DO NOTHING` không chèn gì và trả null. Hai bản tin trùng đến cùng lúc: bản sau chờ bản trước commit
   * rồi mới biết là trùng, nên không bao giờ ghi nhận tiền hai lần.
   */
  async insertIfNew(values: Partial<BankTransfer>, manager: EntityManager): Promise<string | null> {
    const result = await manager
      .createQueryBuilder()
      .insert()
      .into(BankTransfer)
      .values(values)
      .orIgnore()
      .returning(['id'])
      .execute();
    const row = (result.raw as Array<{ id: string }>)[0];
    return row?.id ?? null;
  }

  async update(id: string, changes: Partial<BankTransfer>, manager: EntityManager): Promise<void> {
    await manager.update(BankTransfer, { id }, changes);
  }

  lockById(id: string, manager: EntityManager): Promise<BankTransfer | null> {
    return manager.findOne(BankTransfer, { where: { id }, lock: { mode: 'pessimistic_write' } });
  }

  /** Khoản chuyển kèm thanh toán và đơn đã gắn (để trả mã đơn). */
  findWithOrder(id: string, manager?: EntityManager): Promise<BankTransfer | null> {
    return (manager ?? this.repository.manager).findOne(BankTransfer, {
      where: { id },
      relations: { payment: { order: true } },
    });
  }

  /** Các khoản tiền đã ghi vào một thanh toán (chi tiết đơn, thư "đã nhận thanh toán", hoá đơn). */
  findByPaymentId(paymentId: string, manager?: EntityManager): Promise<BankTransfer[]> {
    return (manager ?? this.repository.manager).find(BankTransfer, {
      where: { paymentId },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
  }

  /** Thanh toán còn khoản chuyển thừa chưa hoàn (khoản vẫn MATCHED, chưa có giờ xử lý). */
  async hasPendingExcess(paymentId: string, manager?: EntityManager): Promise<boolean> {
    const count = await (manager ?? this.repository.manager).count(BankTransfer, {
      where: { paymentId, status: 'MATCHED', issue: 'OVERPAID', resolvedAt: IsNull() },
    });
    return count > 0;
  }

  /**
   * Đơn vừa được ghi nhận "Đã hoàn tiền": khoản thiếu / thừa của thanh toán đó coi như đã xử lý (ghi người, giờ, mã tham
   * chiếu) nhưng VẪN MATCHED, vì tiền của chúng đã vào đơn.
   */
  async resolveRefundedAtOrder(
    paymentId: string,
    resolution: TransferResolution,
    manager: EntityManager,
  ): Promise<void> {
    await manager.update(
      BankTransfer,
      { paymentId, status: 'MATCHED', issue: In([...MATCHED_ISSUES_REFUNDED_AT_ORDER]), resolvedAt: IsNull() },
      resolution,
    );
  }

  /** Thanh toán đã được trả đủ: các khoản chuyển thiếu trước đó của nó không còn là vấn đề. */
  async clearUnderpaidIssues(paymentId: string, manager: EntityManager): Promise<void> {
    await manager.update(BankTransfer, { paymentId, issue: 'UNDERPAID' }, { issue: null });
  }

  async findPage(filter: ReconcileListFilter, page: number, limit: number): Promise<[BankTransfer[], number]> {
    const builder = this.repository
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.payment', 'p')
      .leftJoinAndSelect('p.order', 'o')
      .orderBy('t.createdAt', 'DESC')
      .addOrderBy('t.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    if (filter === 'NEEDS_REVIEW') {
      // Khoản chuyển thiếu KHÔNG nằm ở đây: đơn còn chờ thì chờ khách chuyển nốt (AWAITING_BALANCE), đơn đã huỷ thì
      // phần đã nhận được hoàn ở đơn. Khoản thừa nằm ở đây tới khi đơn được ghi nhận "Đã hoàn tiền".
      builder.where(
        new Brackets((where) => {
          where
            .where('t.status = :unmatched', { unmatched: 'UNMATCHED' })
            .orWhere('t.status = :matched AND t.issue = :overpaid AND t.resolvedAt IS NULL', {
              matched: 'MATCHED',
              overpaid: 'OVERPAID',
            });
        }),
      );
    } else if (filter === 'AWAITING_BALANCE') {
      builder
        .where('t.status = :matched', { matched: 'MATCHED' })
        .andWhere('t.issue = :underpaid', { underpaid: 'UNDERPAID' })
        .andWhere('o.orderStatus = :pendingPayment', { pendingPayment: ORDER_STATUS.PENDING_PAYMENT });
    } else if (filter !== 'ALL') {
      builder.where('t.status = :status', { status: filter });
    }
    return builder.getManyAndCount();
  }
}
