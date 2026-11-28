import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Brand } from '../entities/brand.entity';
import { SkinType } from '../entities/skin-type.entity';

/** Các bảng tra cứu nhỏ mà form quản trị cần để hiện ô chọn. */
@Injectable()
export class LookupRepository {
  constructor(
    @InjectRepository(Brand) private readonly brands: Repository<Brand>,
    @InjectRepository(SkinType) private readonly skinTypes: Repository<SkinType>,
  ) {}

  async brandNames(): Promise<string[]> {
    const rows = await this.brands.find({ select: { name: true } });
    return rows.map((brand) => brand.name).sort((a, b) => a.localeCompare(b, 'vi'));
  }

  async skinTypeNames(): Promise<string[]> {
    const rows = await this.skinTypes.find({ order: { id: 'ASC' } });
    return rows.map((skinType) => skinType.name);
  }
}
