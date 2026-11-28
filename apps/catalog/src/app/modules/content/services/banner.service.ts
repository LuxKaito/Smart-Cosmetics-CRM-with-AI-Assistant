import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  BannerDetailResponseDto,
  BannerListQueryDto,
  BannerListResponseDto,
  ContentDeleteResponseDto,
} from '@common/interfaces/gateway/content/content.dto';
import { AdminBannerUpdateTcpRequest } from '@common/interfaces/tcp/content';
import { rpcError } from '@common/utils/rpc.util';
import { Banner } from '../entities/banner.entity';
import { toBannerResponse } from '../mappers/content.mapper';
import { normalizeBannerInput, parseBannerPosition } from '../utils/content-input.util';

const isBannerId = (id: unknown): id is string => typeof id === 'string' && /^\d{1,18}$/.test(id);
const ORDER = { position: 'ASC', sortOrder: 'ASC', id: 'ASC' } as const;

/** Banner trang chủ: khách chỉ thấy banner đang bật; quản trị viên thấy tất cả. */
@Injectable()
export class BannerService {
  constructor(@InjectRepository(Banner) private readonly banners: Repository<Banner>) {}

  async getPublicList(query: BannerListQueryDto): Promise<BannerListResponseDto> {
    const position = parseBannerPosition(query?.position);
    if (position === null) return { items: [] };

    const banners = await this.banners.find({
      where: { isActive: true, ...(position ? { position } : {}) },
      order: ORDER,
    });
    return { items: banners.map(toBannerResponse) };
  }

  async getAdminList(query: BannerListQueryDto): Promise<BannerListResponseDto> {
    const position = parseBannerPosition(query?.position);
    if (position === null) return { items: [] };

    const banners = await this.banners.find({ where: position ? { position } : {}, order: ORDER });
    return { items: banners.map(toBannerResponse) };
  }

  async create(payload: unknown): Promise<BannerDetailResponseDto> {
    const { value, errors } = normalizeBannerInput(payload, { partial: false });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    const banner = await this.banners.save(this.banners.create(value));
    return { banner: toBannerResponse(banner) };
  }

  async update(request: AdminBannerUpdateTcpRequest): Promise<BannerDetailResponseDto> {
    const banner = await this.findById(request?.id);
    const { value, errors } = normalizeBannerInput(request?.payload, { partial: true });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    Object.assign(banner, value);
    return { banner: toBannerResponse(await this.banners.save(banner)) };
  }

  async remove(id: string): Promise<ContentDeleteResponseDto> {
    const banner = await this.findById(id);
    await this.banners.delete(banner.id);
    return { deleted: true };
  }

  private async findById(id: unknown): Promise<Banner> {
    const banner = isBannerId(id) ? await this.banners.findOneBy({ id }) : null;
    if (!banner) throw rpcError(ERROR_CODE.BANNER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return banner;
  }
}
