import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { CreateVoucherDto } from '@common/interfaces/gateway/voucher/voucher.dto';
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
import { validateVoucherDefinition, VoucherChanges, VoucherPatch, voucherPatchOf } from '../utils/voucher.util';

/**
 * Quản trị voucher (mục 6.9 của thiết kế): mã viết hoa và duy nhất, xoá là ngừng kích hoạt.
 * Sửa và xoá chỉ ghi đúng các cột quản trị viên đổi (`UPDATE ... SET <cột đổi>`), không `save(entity)`: save ghi lại cả
 * `used_count` đọc từ trước, xoá mất lượt dùng mà đơn hàng vừa tăng trong lúc đó.
 */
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
    const patch = this.patchOf({ minOrderValue: 0, usageLimit: 0, perUserLimit: 1, isActive: true, ...input });
    const code = patch.code ?? '';
    if (await this.voucherRepository.findByCode(code)) {
      throw rpcError(ERROR_CODE.VOUCHER_CODE_EXISTS, HttpStatus.CONFLICT, { code });
    }

    // Dòng mới: chưa có đơn nào dùng nên ghi usedCount = 0 bằng save() là đúng.
    const voucher = this.voucherRepository.create({ maxDiscount: null, description: null, ...patch, usedCount: 0 });
    this.normalizeAndValidate(voucher, patch);
    return { voucher: toVoucherDto(await this.voucherRepository.save(voucher)) };
  }

  async update(request: VoucherAdminUpdateTcpRequest): Promise<VoucherAdminTcpResponse> {
    const current = await this.requireVoucher(request.id);
    const patch = this.patchOf(request.changes as VoucherChanges);

    if (patch.code !== undefined) {
      const duplicate = await this.voucherRepository.findByCode(patch.code);
      if (duplicate && duplicate.id !== current.id) {
        throw rpcError(ERROR_CODE.VOUCHER_CODE_EXISTS, HttpStatus.CONFLICT, { code: patch.code });
      }
    }

    // Kiểm trên bản gộp (sửa một trường có thể làm sai quan hệ với trường khác), nhưng chỉ ghi các cột trong patch.
    const merged = Object.assign(new Voucher(), current, patch);
    this.normalizeAndValidate(merged, patch);
    // Đổi sang loại cố định thì trần giảm đang có cũng phải xoá ở database.
    // Trần gửi kèm một voucher loại cố định cũng bị bỏ (ghi null), như khi tạo.
    if ('maxDiscount' in patch || merged.maxDiscount !== current.maxDiscount) patch.maxDiscount = merged.maxDiscount;

    if (Object.keys(patch).length > 0) await this.voucherRepository.update(current.id, patch);
    return { voucher: toVoucherDto(await this.requireVoucher(current.id)) };
  }

  /** Không xoá dòng: voucher còn được các đơn cũ tham chiếu. */
  async delete(id: string): Promise<VoucherAdminDeleteTcpResponse> {
    const voucher = await this.requireVoucher(id);
    await this.voucherRepository.update(voucher.id, { isActive: false });
    return { deleted: true, voucher: toVoucherDto(await this.requireVoucher(voucher.id)) };
  }

  private async requireVoucher(id: string): Promise<Voucher> {
    const voucher = await this.voucherRepository.findById(String(id ?? ''));
    if (!voucher) throw rpcError(ERROR_CODE.VOUCHER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return voucher;
  }

  private patchOf(changes: VoucherChanges): VoucherPatch {
    const result = voucherPatchOf(changes);
    if ('invalid' in result) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [`${result.invalid} không hợp lệ`]);
    }
    return result.patch;
  }

  /** Tên trống thì lấy theo mã; loại cố định không có trần giảm; rồi kiểm toàn bộ định nghĩa. */
  private normalizeAndValidate(voucher: Voucher, patch: VoucherPatch): void {
    if (!voucher.name) voucher.name = voucher.code;
    if (patch.name !== undefined && !patch.name) patch.name = voucher.name;
    // Mức giảm tối đa chỉ có nghĩa với loại phần trăm.
    if (voucher.discountType === 'fixed') voucher.maxDiscount = null;

    const invalid = validateVoucherDefinition(voucher);
    if (invalid) throw rpcError(ERROR_CODE[invalid], HttpStatus.BAD_REQUEST);
  }
}
