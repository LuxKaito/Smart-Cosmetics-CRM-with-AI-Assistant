import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  AddressListResponseDto,
  CreateAddressRequestDto,
  UpdateAddressRequestDto,
} from '@common/interfaces/gateway/user/user.dto';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { ShippingAddress } from '../entities/shipping-address.entity';
import { sortAddresses, toAddressDto } from '../mappers/user.mapper';
import { UserService } from './user.service';

const DEFAULT_LABEL = 'Địa chỉ giao hàng';
const EDITABLE_FIELDS = ['label', 'fullName', 'phone', 'province', 'district', 'ward', 'addressLine'] as const;

/**
 * Địa chỉ giao hàng của người dùng. Mỗi người có tối đa một địa chỉ mặc định (chỉ mục duy nhất có điều kiện), nên khi
 * đặt mặc định mới phải bỏ mặc định cũ TRƯỚC trong cùng transaction.
 */
@Injectable()
export class AddressService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userService: UserService,
  ) {}

  private async list(userId: string, manager: EntityManager): Promise<AddressListResponseDto> {
    const addresses = await manager.find(ShippingAddress, { where: { userId } });
    return { addresses: sortAddresses(addresses).map(toAddressDto) };
  }

  private clearDefault(userId: string, manager: EntityManager) {
    return manager.update(ShippingAddress, { userId, isDefault: true }, { isDefault: false });
  }

  /** Địa chỉ phải thuộc đúng người dùng; địa chỉ của người khác được coi như không tồn tại. */
  private async requireOwned(userId: string, addressId: string, manager: EntityManager): Promise<ShippingAddress> {
    const address = /^\d{1,18}$/.test(String(addressId))
      ? await manager.findOne(ShippingAddress, {
          where: { id: String(addressId), userId },
          lock: { mode: 'pessimistic_write' },
        })
      : null;
    if (!address) throw rpcError(ERROR_CODE.ADDRESS_NOT_FOUND, HttpStatus.NOT_FOUND);
    return address;
  }

  async create(userId: string, input: CreateAddressRequestDto): Promise<AddressListResponseDto> {
    const user = await this.userService.requireUser(userId);
    return runInTransaction(this.dataSource, async (manager) => {
      // Địa chỉ đầu tiên luôn là mặc định để trang đặt hàng có sẵn địa chỉ.
      const isDefault =
        input.isDefault === true || (await manager.count(ShippingAddress, { where: { userId: user.id } })) === 0;
      if (isDefault) await this.clearDefault(user.id, manager);
      await manager.save(
        manager.create(ShippingAddress, {
          userId: user.id,
          label: input.label || DEFAULT_LABEL,
          fullName: input.fullName,
          phone: input.phone,
          province: input.province,
          district: input.district,
          ward: input.ward,
          addressLine: input.addressLine,
          isDefault,
        }),
      );
      return this.list(user.id, manager);
    });
  }

  async update(userId: string, addressId: string, changes: UpdateAddressRequestDto): Promise<AddressListResponseDto> {
    return runInTransaction(this.dataSource, async (manager) => {
      const address = await this.requireOwned(userId, addressId, manager);
      for (const field of EDITABLE_FIELDS) {
        const value = changes[field];
        if (value !== undefined && value !== '') address[field] = value;
      }
      if (changes.isDefault === true && !address.isDefault) {
        await this.clearDefault(address.userId, manager);
        address.isDefault = true;
      }
      // Bỏ dấu mặc định trực tiếp không được phép: muốn đổi thì đặt địa chỉ khác làm mặc định.
      await manager.save(address);
      return this.list(address.userId, manager);
    });
  }

  async remove(userId: string, addressId: string): Promise<AddressListResponseDto> {
    return runInTransaction(this.dataSource, async (manager) => {
      const address = await this.requireOwned(userId, addressId, manager);
      await manager.delete(ShippingAddress, { id: address.id });
      if (address.isDefault) {
        // Xoá địa chỉ mặc định thì địa chỉ mới nhất còn lại lên thay.
        const next = await manager.findOne(ShippingAddress, {
          where: { userId: address.userId },
          order: { createdAt: 'DESC' },
        });
        if (next) await manager.update(ShippingAddress, { id: next.id }, { isDefault: true });
      }
      return this.list(address.userId, manager);
    });
  }
}
