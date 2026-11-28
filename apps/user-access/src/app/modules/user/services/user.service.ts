import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ROLE } from '@common/constants/enum/role.enum';
import { UpdateProfileRequestDto, UserDto } from '@common/interfaces/gateway/user/user.dto';
import { AuthUserGrpc } from '@common/interfaces/grpc/user-access';
import { CustomerUpdatedEvent, UserRegisteredEvent } from '@common/interfaces/queue/events.interface';
import { IdentityProfile } from '@common/interfaces/tcp/authorizer';
import { CustomerSummaryTcpResponse, EnsureFromIdentityTcpResponse } from '@common/interfaces/tcp/user';
import { KafkaService } from '@common/kafka/kafka.service';
import { rpcError } from '@common/utils/rpc.util';
import { isUniqueViolation, runInTransaction } from '../../../common/transaction.util';
import { CUSTOMER_CODE_SEQUENCE, RoleService } from '../../role/services/role.service';
import { FavoriteProduct } from '../entities/favorite-product.entity';
import { User } from '../entities/user.entity';
import { toAuthUserGrpc, toCustomerSummary, toUserDto } from '../mappers/user.mapper';
import { UserRepository } from '../repositories/user.repository';
import { formatCustomerCode } from '../utils/customer-code.util';
import { AuthorizerClientService } from './authorizer-client.service';

@Injectable()
export class UserService {
  private readonly logger = new Logger(UserService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userRepository: UserRepository,
    private readonly roleService: RoleService,
    private readonly authorizer: AuthorizerClientService,
    private readonly kafka: KafkaService,
  ) {}

  /** Mã khách hàng kế tiếp. Sequence không quay lui khi transaction bị huỷ nên mã có thể nhảy cóc nhưng không bao giờ trùng. */
  async nextCustomerCode(manager: EntityManager): Promise<string> {
    const [row] = await manager.query(`SELECT nextval('${CUSTOMER_CODE_SEQUENCE}') AS value`);
    return formatCustomerCode(row.value);
  }

  /** Mã các sản phẩm yêu thích, mới lưu đứng trước. */
  async favoriteCodes(userId: string, manager: EntityManager = this.dataSource.manager): Promise<string[]> {
    const rows = await manager.find(FavoriteProduct, {
      where: { userId },
      order: { createdAt: 'DESC', productCode: 'ASC' },
    });
    return rows.map((row) => row.productCode);
  }

  async getAuthUser(keycloakUserId: string): Promise<AuthUserGrpc | null> {
    if (!keycloakUserId) return null;
    const user = await this.userRepository.findByKeycloakId(keycloakUserId);
    return user ? toAuthUserGrpc(user) : null;
  }

  async requireUser(userId: string): Promise<User> {
    const user = await this.userRepository.findProfileById(userId);
    if (!user) throw rpcError(ERROR_CODE.USER_NOT_FOUND, HttpStatus.NOT_FOUND);
    return user;
  }

  async toDto(user: User): Promise<UserDto> {
    return toUserDto(user, await this.favoriteCodes(user.id));
  }

  async getProfile(userId: string): Promise<UserDto> {
    return this.toDto(await this.requireUser(userId));
  }

  async recordLogin(userId: string): Promise<UserDto> {
    const user = await this.requireUser(userId);
    user.lastLoginAt = new Date();
    await this.userRepository.updateFields(user.id, { lastLoginAt: user.lastLoginAt });
    return this.toDto(user);
  }

  /**
   * Phát customer-updated để ai-bridge cập nhật dòng khách hàng bên chatbot. Chỉ khách hàng (có mã KH) mới phát.
   * @param justVerified true CHỈ khi gọi ngay sau lúc khách vừa xác thực email thành công (RegistrationService.verifyEmail).
   *   Không suy ra từ `user.emailVerified`: hàm này còn phục vụ sửa hồ sơ, quản trị sửa, phát lại ban đêm, và tài khoản
   *   mẫu đã xác thực sẵn không được nhận tín hiệu này (ai-bridge dựa vào nó để đặt email nhận thông báo của chatbot).
   */
  async emitCustomerUpdated(user: User, justVerified = false): Promise<void> {
    if (!user.customerCode) return;
    const event: CustomerUpdatedEvent = {
      customerCode: user.customerCode,
      email: user.email,
      name: user.name,
      phone: user.phone ?? null,
    };
    if (justVerified) event.emailVerified = true;
    await this.kafka.emit(KAFKA_TOPIC.CUSTOMER_UPDATED, event, user.customerCode);
  }

  async updateProfile(userId: string, changes: UpdateProfileRequestDto, processId?: string): Promise<UserDto> {
    const user = await this.requireUser(userId);
    const update: Partial<Pick<User, 'name' | 'phone'>> = {};
    if (changes.name !== undefined && changes.name !== user.name) update.name = changes.name;
    if (changes.phone !== undefined && (changes.phone || null) !== user.phone) update.phone = changes.phone || null;

    if (Object.keys(update).length > 0) {
      await this.userRepository.updateFields(user.id, update);
      Object.assign(user, update);
      // Sau khi dữ liệu gốc đã ghi: đồng bộ tên sang Keycloak (authorizer đồng thời xoá đệm xác thực) và báo cho chatbot.
      await this.authorizer.bestEffort('Đồng bộ hồ sơ sang Keycloak', () =>
        update.name !== undefined
          ? this.authorizer.updateUser({ keycloakUserId: user.keycloakUserId, name: user.name }, processId)
          : this.authorizer.invalidate(user.keycloakUserId, processId),
      );
      await this.emitCustomerUpdated(user);
    }
    return this.toDto(user);
  }

  /**
   * Lấy hồ sơ theo tài khoản Keycloak, tạo mới nếu chưa có. Dùng khi đăng nhập Google: Keycloak đã có tài khoản
   * nhưng user-access chưa có hồ sơ ở lần đầu.
   */
  async ensureFromIdentity(identity: IdentityProfile): Promise<EnsureFromIdentityTcpResponse> {
    const existing = await this.userRepository.findByKeycloakId(identity.keycloakUserId);
    if (existing) {
      const changes: Partial<Pick<User, 'emailVerified' | 'avatarUrl'>> = {};
      // Google đã xác nhận email thì coi như đã xác thực, kể cả khi tài khoản đăng ký bằng mật khẩu chưa bấm liên kết.
      if (identity.emailVerified && !existing.emailVerified) changes.emailVerified = true;
      if (identity.avatarUrl && !existing.avatarUrl) changes.avatarUrl = identity.avatarUrl;
      await this.userRepository.updateFields(existing.id, changes);
      return { user: await this.getProfile(existing.id), created: false };
    }

    // Keycloak không cho trùng email, nên hồ sơ cùng email chính là người này với id Keycloak cũ (tài khoản được tạo lại).
    const sameEmail = await this.userRepository.findByEmail(identity.email);
    if (sameEmail) {
      await this.userRepository.updateFields(sameEmail.id, {
        keycloakUserId: identity.keycloakUserId,
        emailVerified: sameEmail.emailVerified || identity.emailVerified,
      });
      return { user: await this.getProfile(sameEmail.id), created: false };
    }

    let created: User;
    try {
      created = await runInTransaction(this.dataSource, async (manager) => {
        const user = manager.create(User, {
          keycloakUserId: identity.keycloakUserId,
          customerCode: await this.nextCustomerCode(manager),
          email: identity.email.toLowerCase(),
          name: identity.name.slice(0, 120),
          avatarUrl: identity.avatarUrl,
          emailVerified: identity.emailVerified,
          roles: [await this.roleService.getByName(ROLE.CUSTOMER, manager)],
        });
        return manager.save(user);
      });
    } catch (error) {
      // Hai yêu cầu callback đến cùng lúc: yêu cầu thua đọc lại hồ sơ mà yêu cầu thắng vừa tạo.
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.userRepository.findByKeycloakId(identity.keycloakUserId);
      if (!winner) throw error;
      return { user: await this.getProfile(winner.id), created: false };
    }

    const event: UserRegisteredEvent = {
      userId: String(created.id),
      customerCode: created.customerCode,
      email: created.email,
      name: created.name,
      phone: null,
      // Email đã được Google xác thực nên không cần thư xác thực.
      verifyUrl: null,
    };
    await this.kafka.emit(KAFKA_TOPIC.USER_REGISTERED, event, created.customerCode ?? undefined);
    this.logger.log(`Đã tạo hồ sơ ${created.customerCode} từ đăng nhập qua nhà cung cấp danh tính.`);
    return { user: await this.getProfile(created.id), created: true };
  }

  async getByCustomerCodes(customerCodes: string[]): Promise<CustomerSummaryTcpResponse[]> {
    const codes = [...new Set((customerCodes ?? []).filter((code) => typeof code === 'string' && code))].slice(0, 500);
    return (await this.userRepository.findByCustomerCodes(codes)).map(toCustomerSummary);
  }

  async getByCustomerCode(customerCode: string): Promise<CustomerSummaryTcpResponse | null> {
    return (await this.getByCustomerCodes([customerCode]))[0] ?? null;
  }
}
