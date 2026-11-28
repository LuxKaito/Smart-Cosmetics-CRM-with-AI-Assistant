import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankTransfer } from './entities/bank-transfer.entity';
import { Payment } from './entities/payment.entity';
import { BankTransferRepository } from './repositories/bank-transfer.repository';
import { PaymentRepository } from './repositories/payment.repository';
import { SepayService } from './services/sepay.service';

/**
 * Phần của thanh toán mà việc đặt, huỷ, xem và xác nhận đơn cần tới (bản ghi thanh toán, khoản tiền đã ghi vào đơn,
 * thông tin chuyển khoản).
 * Tách khỏi PaymentModule vì PaymentModule lại cần OrderModule (webhook đổi trạng thái đơn, hết hạn thì huỷ đơn).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Payment, BankTransfer])],
  providers: [PaymentRepository, BankTransferRepository, SepayService],
  exports: [PaymentRepository, BankTransferRepository, SepayService, TypeOrmModule],
})
export class PaymentCoreModule {}
