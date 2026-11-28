import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, EntityManager, Repository } from 'typeorm';
import { ReconcileListFilter } from '@common/interfaces/gateway/payment/payment.dto';
import { BankTransfer } from '../entities/bank-transfer.entity';

/** Các vấn đề vẫn cần quản trị viên xem dù khoản tiền đã gắn được vào đơn. */
const REVIEW_ISSUES_WHEN_MATCHED = ['UNDERPAID', 'OVERPAID'];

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
      builder.where(
        new Brackets((where) => {
          where
            .where('t.status = :unmatched', { unmatched: 'UNMATCHED' })
            .orWhere('t.status = :matched AND t.issue IN (:...issues)', {
              matched: 'MATCHED',
              issues: REVIEW_ISSUES_WHEN_MATCHED,
            });
        }),
      );
    } else if (filter !== 'ALL') {
      builder.where('t.status = :status', { status: filter });
    }
    return builder.getManyAndCount();
  }
}
