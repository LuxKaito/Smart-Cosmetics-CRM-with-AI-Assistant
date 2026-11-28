import {
  AdminVoucherDeleteResponseDto,
  AdminVoucherListQueryDto,
  AdminVoucherListResponseDto,
  AdminVoucherResponseDto,
  CreateVoucherDto,
  SaveVoucherResponseDto,
  UpdateVoucherDto,
  VoucherListQueryDto,
  VoucherListResponseDto,
} from '../../gateway/voucher/voucher.dto';

// Hợp đồng TCP giữa BFF và order cho voucher.

export type VoucherPublicListTcpRequest = VoucherListQueryDto;
export type VoucherListTcpResponse = VoucherListResponseDto;

export interface VoucherMyListTcpRequest {
  customerCode: string;
}

export interface VoucherSaveTcpRequest {
  customerCode: string;
  code: string;
}
export type VoucherSaveTcpResponse = SaveVoucherResponseDto;

export type VoucherAdminListTcpRequest = AdminVoucherListQueryDto;
export type VoucherAdminListTcpResponse = AdminVoucherListResponseDto;

export type VoucherAdminCreateTcpRequest = CreateVoucherDto;
export type VoucherAdminTcpResponse = AdminVoucherResponseDto;

export interface VoucherAdminUpdateTcpRequest {
  id: string;
  changes: UpdateVoucherDto;
}

/** Khoá chính của voucher. */
export type VoucherAdminDeleteTcpRequest = string;
export type VoucherAdminDeleteTcpResponse = AdminVoucherDeleteResponseDto;
