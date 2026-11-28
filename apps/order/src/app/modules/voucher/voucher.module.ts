import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VoucherController } from './controllers/voucher.controller';
import { CustomerVoucher } from './entities/customer-voucher.entity';
import { VoucherRedemption } from './entities/voucher-redemption.entity';
import { Voucher } from './entities/voucher.entity';
import { VoucherRepository } from './repositories/voucher.repository';
import { VoucherAdminService } from './services/voucher-admin.service';
import { VoucherService } from './services/voucher.service';

@Module({
  imports: [TypeOrmModule.forFeature([Voucher, CustomerVoucher, VoucherRedemption])],
  controllers: [VoucherController],
  providers: [VoucherService, VoucherAdminService, VoucherRepository],
  exports: [VoucherService, VoucherRepository],
})
export class VoucherModule {}
