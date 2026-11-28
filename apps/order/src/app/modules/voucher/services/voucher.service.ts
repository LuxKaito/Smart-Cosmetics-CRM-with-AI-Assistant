import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { VoucherResponseDto } from '@common/interfaces/gateway/voucher/voucher.dto';
import { VoucherListTcpResponse, VoucherSaveTcpRequest, VoucherSaveTcpResponse } from '@common/interfaces/tcp/voucher';
import { rpcError } from '@common/utils/rpc.util';
import { Voucher } from '../entities/voucher.entity';
import { toVoucherDto } from '../mappers/voucher.mapper';
import { VoucherRepository } from '../repositories/voucher.repository';
import { evaluateVoucher, getVoucherUnavailableReason, VoucherEvaluation } from '../utils/voucher.util';

const DEFAULT_PUBLIC_LIMIT = 12;

/** Một voucher trong ví kèm kết quả xét với một số tiền hàng. */
export interface EvaluatedVoucher {
  voucher: Voucher;
  evaluation: VoucherEvaluation;
}

@Injectable()
export class VoucherService {
  constructor(private readonly voucherRepository: VoucherRepository) {}

  /** Voucher đang chạy, hiện công khai ở trang chủ. */
  async getPublicList(limit?: number): Promise<VoucherListTcpResponse> {
    const vouchers = await this.voucherRepository.findPublic(new Date(), limit ?? DEFAULT_PUBLIC_LIMIT);
    return { items: vouchers.map((voucher) => toVoucherDto(voucher)) };
  }

  /** Ví voucher của khách. Chưa có giỏ để xét nên `eligible` chỉ nói voucher còn dùng được hay không. */
  async getMyList(customerCode: string): Promise<VoucherListTcpResponse> {
    const wallet = await this.evaluateWallet(customerCode, null);
    return { items: wallet.map(({ voucher, evaluation }) => toVoucherDto(voucher, evaluation)) };
  }

  /** Lưu voucher vào ví. Chỉ lưu được voucher đang chạy; lưu lại lần hai vẫn thành công. */
  async save(request: VoucherSaveTcpRequest): Promise<VoucherSaveTcpResponse> {
    const voucher = await this.voucherRepository.findByCode(request.code);
    if (!voucher) throw rpcError(ERROR_CODE.VOUCHER_NOT_FOUND, HttpStatus.NOT_FOUND);

    const reason = getVoucherUnavailableReason(voucher, new Date());
    if (reason) throw rpcError(ERROR_CODE.VOUCHER_NOT_AVAILABLE, HttpStatus.BAD_REQUEST, { reason });

    await this.voucherRepository.saveToWallet(request.customerCode, voucher.id);
    return { saved: true, voucher: toVoucherDto(voucher) };
  }

  /**
   * Xét mọi voucher trong ví của khách với một số tiền hàng.
   * @param merchandiseTotal null khi chưa có giỏ: bỏ qua điều kiện giá trị tối thiểu
   */
  async evaluateWallet(customerCode: string, merchandiseTotal: number | null): Promise<EvaluatedVoucher[]> {
    const vouchers = await this.voucherRepository.findWallet(customerCode);
    const usage = await this.voucherRepository.countUsageByCustomer(
      customerCode,
      vouchers.map((voucher) => voucher.id),
    );
    const now = new Date();

    return vouchers.map((voucher) => {
      const evaluation = evaluateVoucher(voucher, {
        // Chưa có giỏ: xét như thể tiền hàng vừa đạt mức tối thiểu, để chỉ còn lại các lý do thuộc về voucher và khách.
        merchandiseTotal: merchandiseTotal ?? voucher.minOrderValue,
        now,
        usedByCustomer: usage.get(voucher.id) ?? 0,
      });
      // Không có giỏ thì không có số tiền giảm thật để báo.
      return { voucher, evaluation: merchandiseTotal === null ? { ...evaluation, discountAmount: 0 } : evaluation };
    });
  }

  /**
   * Voucher mà khách chọn áp dụng cho giỏ: phải nằm trong ví và đủ điều kiện (mục 6.5 của thiết kế).
   * Ném lỗi nghiệp vụ tương ứng khi không dùng được.
   */
  pickFromWallet(wallet: EvaluatedVoucher[], code: string): EvaluatedVoucher {
    const wanted = code.trim().toUpperCase();
    const entry = wallet.find(({ voucher }) => voucher.code === wanted);
    if (!entry) throw rpcError(ERROR_CODE.VOUCHER_NOT_SAVED, HttpStatus.BAD_REQUEST, { code: wanted });

    const { evaluation } = entry;
    if (evaluation.eligible) return entry;
    if (evaluation.disabledReason === 'MIN_ORDER_NOT_MET') {
      throw rpcError(ERROR_CODE.VOUCHER_NOT_ELIGIBLE, HttpStatus.BAD_REQUEST, {
        code: wanted,
        missingAmount: evaluation.missingAmount,
      });
    }
    if (evaluation.disabledReason === 'USER_LIMIT_REACHED') {
      throw rpcError(ERROR_CODE.VOUCHER_USAGE_LIMIT_REACHED, HttpStatus.BAD_REQUEST, { code: wanted });
    }
    throw rpcError(ERROR_CODE.VOUCHER_NOT_AVAILABLE, HttpStatus.BAD_REQUEST, {
      code: wanted,
      reason: evaluation.disabledReason,
    });
  }

  toDto(entry: EvaluatedVoucher): VoucherResponseDto {
    return toVoucherDto(entry.voucher, entry.evaluation);
  }
}
