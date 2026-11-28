import { VoucherResponseDto } from '@common/interfaces/gateway/voucher/voucher.dto';
import { Voucher } from '../entities/voucher.entity';
import { VoucherEvaluation } from '../utils/voucher.util';

/**
 * Voucher trả cho frontend.
 * @param evaluation kết quả xét với giỏ và khách hiện tại; bỏ trống ở API quản trị.
 */
export const toVoucherDto = (voucher: Voucher, evaluation?: VoucherEvaluation): VoucherResponseDto => ({
  _id: voucher.id,
  code: voucher.code,
  name: voucher.name,
  description: voucher.description,
  discountType: voucher.discountType,
  discountValue: voucher.discountValue,
  minOrderValue: voucher.minOrderValue,
  maxDiscount: voucher.maxDiscount,
  startDate: voucher.startDate.toISOString(),
  endDate: voucher.endDate.toISOString(),
  usageLimit: voucher.usageLimit,
  usedCount: voucher.usedCount,
  perUserLimit: voucher.perUserLimit,
  isActive: voucher.isActive,
  createdAt: voucher.createdAt?.toISOString(),
  updatedAt: voucher.updatedAt?.toISOString(),
  ...(evaluation
    ? {
        eligible: evaluation.eligible,
        disabledReason: evaluation.disabledReason,
        missingAmount: evaluation.missingAmount,
        discountAmount: evaluation.discountAmount,
      }
    : {}),
});
