import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { SavedProductIdsResponseDto } from '@common/interfaces/gateway/user/user.dto';
import { rpcError } from '@common/utils/rpc.util';
import { FavoriteProduct } from '../entities/favorite-product.entity';
import { UserService } from './user.service';

/** Mã sản phẩm do catalog sinh (SP000001); chỉ nhận chữ, số, gạch để không lưu rác vào bảng. */
const PRODUCT_CODE = /^[A-Za-z0-9_-]{1,32}$/;

/** Danh sách yêu thích. user-access chỉ giữ mã sản phẩm; BFF hỏi catalog để lấy tên, giá, ảnh. */
@Injectable()
export class FavoriteService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userService: UserService,
  ) {}

  private static normalize(productCode: string): string {
    const code = String(productCode ?? '').trim();
    if (!PRODUCT_CODE.test(code))
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['Mã sản phẩm không hợp lệ.']);
    return code;
  }

  async list(userId: string): Promise<SavedProductIdsResponseDto> {
    return { savedProductIds: await this.userService.favoriteCodes(String(userId)) };
  }

  /** Thêm lặp lại cùng một sản phẩm không sinh dòng trùng và không báo lỗi. */
  async add(userId: string, productCode: string): Promise<SavedProductIdsResponseDto> {
    const code = FavoriteService.normalize(productCode);
    const user = await this.userService.requireUser(userId);
    await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(FavoriteProduct)
      .values({ userId: user.id, productCode: code })
      .orIgnore()
      .execute();
    return this.list(user.id);
  }

  async remove(userId: string, productCode: string): Promise<SavedProductIdsResponseDto> {
    const code = FavoriteService.normalize(productCode);
    const user = await this.userService.requireUser(userId);
    await this.dataSource.manager.delete(FavoriteProduct, { userId: user.id, productCode: code });
    return this.list(user.id);
  }
}
