import {
  AdminFlashSaleDeleteResponseDto,
  AdminFlashSaleDetailDto,
  AdminFlashSaleListQueryDto,
  AdminFlashSaleListResponseDto,
  FlashSaleCurrentResponseDto,
  FlashSalePayloadDto,
} from '../../gateway/flash-sale/flash-sale.dto';

// Hợp đồng TCP giữa BFF và catalog cho flash sale. Luôn là DTO, không bao giờ là entity của catalog.

export type FlashSaleCurrentTcpResponse = FlashSaleCurrentResponseDto;

export type FlashSaleAdminListTcpRequest = AdminFlashSaleListQueryDto;
export type FlashSaleAdminListTcpResponse = AdminFlashSaleListResponseDto;

/** Mã đợt (FS-…). Dùng chung cho xem, dừng, xoá. */
export type FlashSaleAdminCodeTcpRequest = string;
export type FlashSaleAdminTcpResponse = AdminFlashSaleDetailDto;

export type FlashSaleAdminCreateTcpRequest = FlashSalePayloadDto;

export interface FlashSaleAdminUpdateTcpRequest {
  code: string;
  payload: FlashSalePayloadDto;
}

export type FlashSaleAdminDeleteTcpResponse = AdminFlashSaleDeleteResponseDto;
