import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { InventorySettingsDto, ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { SettingsUpdateTcpRequest } from '@common/interfaces/tcp/settings';
import { rpcError } from '@common/utils/rpc.util';
import { SHOP_SETTINGS_ID, ShopSettings } from '../entities/shop-settings.entity';
import { toSettingsColumns, toSettingsValues, toShopSettingsResponse } from '../mappers/settings.mapper';
import { CatalogSettingsConfig, catalogSettingsConfig } from '../settings.config';
import { DEFAULT_SETTINGS } from '../utils/settings-defaults';
import { normalizeSettingsInput } from '../utils/settings-input.util';

/** Thời gian giữ bản đọc trong bộ nhớ; BFF, order, mail đọc thường xuyên nên không vào database mỗi lần. */
export const SETTINGS_CACHE_TTL_MS = 30_000;

/**
 * Cài đặt cửa hàng (một dòng trong shop_settings). Bảng trống thì tạo dòng bằng DEFAULT_SETTINGS ở lần đọc đầu tiên.
 * Bản đọc được giữ 30 giây và bị xoá ngay khi admin lưu.
 */
@Injectable()
export class SettingsService {
  private cache: { value: ShopSettingsDto; expiresAt: number } | null = null;
  /** Tăng mỗi lần lưu: lần đọc bắt đầu trước khi lưu xong thì không được ghi bản cũ vào cache. */
  private generation = 0;

  constructor(
    @InjectRepository(ShopSettings) private readonly settings: Repository<ShopSettings>,
    @Inject(catalogSettingsConfig.KEY) private readonly config: CatalogSettingsConfig,
  ) {}

  async getSettings(): Promise<ShopSettingsDto> {
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache.value;
    const generation = this.generation;
    const row = await this.findOrCreate(this.settings.manager);
    return generation === this.generation ? this.remember(row) : toShopSettingsResponse(row, this.config.websiteUrl);
  }

  /**
   * Ngưỡng tồn kho dùng chung của catalog: "sắp hết hàng" (còn 1 … `lowStockThreshold`) và "bán chạy" (đã bán từ
   * `bestSellerMinSold`). Một nguồn duy nhất là trang Cài đặt; catalog không giữ hằng số riêng nào.
   */
  async inventory(): Promise<InventorySettingsDto> {
    return (await this.getSettings()).inventory;
  }

  /**
   * Gộp phần admin gửi vào cài đặt đang có rồi ghi. Khoá dòng trong transaction để hai admin lưu cùng lúc không
   * ghi đè mất phần của nhau. Sai dữ liệu -> VALIDATION_ERROR 400, details là danh sách "<nhóm>.<trường>: <lý do>".
   */
  async updateSettings(request: SettingsUpdateTcpRequest): Promise<ShopSettingsDto> {
    this.cache = null;
    this.generation += 1;
    const updatedBy =
      typeof request?.updatedBy === 'string' && request.updatedBy.trim()
        ? request.updatedBy.trim().slice(0, 255)
        : null;

    const saved = await this.settings.manager.transaction(async (manager) => {
      await this.findOrCreate(manager);
      const row = (await manager.findOne(ShopSettings, {
        where: { id: SHOP_SETTINGS_ID },
        lock: { mode: 'pessimistic_write' },
      })) as ShopSettings;

      const { value, errors } = normalizeSettingsInput(toSettingsValues(row), request?.payload);
      if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

      Object.assign(row, toSettingsColumns(value), { updatedBy });
      return manager.save(ShopSettings, row);
    });
    this.generation += 1;
    return this.remember(saved);
  }

  /**
   * Dòng cài đặt; chưa có thì tạo bằng giá trị khởi tạo. BFF, order, mail có thể cùng gặp bảng trống lúc khởi động,
   * nên chèn bằng ON CONFLICT DO NOTHING rồi đọc lại: chỉ một lần chèn có hiệu lực, không ai gặp lỗi trùng khoá.
   */
  private async findOrCreate(manager: EntityManager): Promise<ShopSettings> {
    const existing = await manager.findOneBy(ShopSettings, { id: SHOP_SETTINGS_ID });
    if (existing) return existing;

    await manager
      .createQueryBuilder()
      .insert()
      .into(ShopSettings)
      .values({ ...toSettingsColumns(DEFAULT_SETTINGS), updatedBy: null })
      .orIgnore()
      .execute();
    return (await manager.findOneBy(ShopSettings, { id: SHOP_SETTINGS_ID })) as ShopSettings;
  }

  private remember(row: ShopSettings): ShopSettingsDto {
    const value = toShopSettingsResponse(row, this.config.websiteUrl);
    this.cache = { value, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS };
    return value;
  }
}
