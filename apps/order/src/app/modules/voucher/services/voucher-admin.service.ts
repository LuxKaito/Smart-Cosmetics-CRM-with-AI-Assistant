import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { CreateVoucherDto, UpdateVoucherDto } from '@common/interfaces/gateway/voucher/voucher.dto';
import {
  VoucherAdminDeleteTcpResponse,
  VoucherAdminListTcpRequest,
  VoucherAdminListTcpResponse,
  VoucherAdminTcpResponse,
  VoucherAdminUpdateTcpRequest,
} from '@common/interfaces/tcp/voucher';
import { rpcError } from '@common/utils/rpc.util';
import { Voucher } from '../entities/voucher.entity';
import { toVoucherDto } from '../mappers/voucher.mapper';
import { VoucherRepository } from '../repositories/voucher.repository';
import { validateVoucherDefinition } from '../utils/voucher.util';

/** Quản trị voucher (mục 6.9 của thiết kế): mã viết hoa và duy nhất, xoá là ngừng kích hoạt. */
@Injectable()
export class VoucherAdminService {
  constructor(private readonly voucherRepository: VoucherRepository) {}

  async getList(query: VoucherAdminListTcpRequest): Promise<VoucherAdminListTcpResponse> {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 10;
    const [[vouchers, total], stats] = await Promise.all([
      this.voucherRepository.findAdminPage({ ...query, page, limit }),
      this.voucherRepository.getStats(new Date()),
    ]);

    return {
      items: vouchers.map((voucher) => toVoucherDto(voucher)),
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      stats,
    };
  }

  async create(input: CreateVoucherDto): Promise<VoucherAdminTcpResponse> {
    const code = input.code.trim().toUpperCase();
    if (await this.voucherRepository.findByCode(code)) {
      throw rpcError(ERROR_CODE.VOUCHER_CODE_EXISTS, HttpStatus.CONFLICT, { code });
    }

    const voucher = this.voucherRepository.create({ code, usedCount: 0 });
    this.apply(voucher, { minOrderValue: 0, usageLimit: 0, perUserLimit: 1, isActive: true, ...input });
    return { voucher: toVoucherDto(await this.voucherRepository.save(voucher)) };
  }

  async update(request: VoucherAdminUpdateTcpRequest): Promise<VoucherAdminTcpResponse> {
    const voucher = await this.requireVoucher(request.id);
    const changes = request.changes ?? {};

    if (changes.code !== undefined) {
      const code = changes.code.trim().toUpperCase();
      const duplicate = await this.voucherRepository.findByCode(code);
      if (duplicate && duplicate.id !== voucher.id) {
        throw rpcError(ERROR_CODE.VOUCHER_CODE_EXISTS, HttpStatus.CONFLICT, { code });
      }
      voucher.code = code;
    }

    this.apply(voucher, changes);
    return { voucher: toVoucherDto(await this.voucherRepository.save(voucher)) };
  }

  /** Không xoá dòng: voucher còn được các đơn cũ tham chiếu. */
  async delete(id: string): Promise<VoucherAdminDeleteTcpResponse> {
    const voucher = await this.requireVoucher(id);
    voucher.isActive = false;
    return { deleted: true, voucher: toVoucherDto(await this.voucherRepository.save(voucher)) };
  }

  private async requireVoucher(id: string): Promise<Voucher> {
    const voucher = await this.voucherRepository.findById(String(id ?? ''));
    if (!voucher) throw rpcError(ERROR_CODE.VOUCHER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return voucher;
  }

  /** Ghi các trường được gửi lên rồi kiểm lại toàn bộ định nghĩa (sửa một trường có thể làm sai quan hệ với trường khác). */
  private apply(voucher: Voucher, input: UpdateVoucherDto | CreateVoucherDto): void {
    if (input.name !== undefined) voucher.name = input.name.trim();
    if (!voucher.name) voucher.name = voucher.code;
    if (input.description !== undefined) voucher.description = input.description?.trim() || null;
    if (input.discountType !== undefined) voucher.discountType = input.discountType;
    if (input.discountValue !== undefined) voucher.discountValue = input.discountValue;
    if (input.minOrderValue !== undefined) voucher.minOrderValue = input.minOrderValue;
    if (input.maxDiscount !== undefined) voucher.maxDiscount = input.maxDiscount || null;
    if (input.startDate !== undefined) voucher.startDate = new Date(input.startDate);
    if (input.endDate !== undefined) voucher.endDate = new Date(input.endDate);
    if (input.usageLimit !== undefined) voucher.usageLimit = input.usageLimit;
    if (input.perUserLimit !== undefined) voucher.perUserLimit = input.perUserLimit;
    if (input.isActive !== undefined) voucher.isActive = input.isActive;

    // Mức giảm tối đa chỉ có nghĩa với loại phần trăm.
    if (voucher.discountType === 'fixed') voucher.maxDiscount = null;

    const invalid = validateVoucherDefinition(voucher);
    if (invalid) throw rpcError(ERROR_CODE[invalid], HttpStatus.BAD_REQUEST);
  }
}
