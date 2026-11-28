import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankTransfer } from './entities/bank-transfer.entity';
import { Payment } from './entities/payment.entity';
import { PaymentRepository } from './repositories/payment.repository';
import { SepayService } from './services/sepay.service';

/**
 * Phần của thanh toán mà việc đặt và huỷ đơn cần tới (bản ghi thanh toán, thông tin chuyển khoản).
 * Tách khỏi PaymentModule vì PaymentModule lại cần OrderModule (webhook đổi trạng thái đơn, hết hạn thì huỷ đơn).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Payment, BankTransfer])],
  providers: [PaymentRepository, SepayService],
  exports: [PaymentRepository, SepayService, TypeOrmModule],
})
export class PaymentCoreModule {}
