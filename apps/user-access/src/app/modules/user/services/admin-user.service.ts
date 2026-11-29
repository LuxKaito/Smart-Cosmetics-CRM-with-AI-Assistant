import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ROLE } from '@common/constants/enum/role.enum';
import { AdminUserListResponseDto } from '@common/interfaces/gateway/admin-user/admin-user.dto';
import { UserDto } from '@common/interfaces/gateway/user/user.dto';
import { UserRegisteredEvent } from '@common/interfaces/queue/events.interface';
import {
  AdminAssignRoleTcpRequest,
  AdminCreateUserTcpRequest,
  AdminSetBlockedTcpRequest,
  AdminUpdateUserTcpRequest,
  AdminUserListTcpRequest,
} from '@common/interfaces/tcp/user';
import { KafkaService } from '@common/kafka/kafka.service';
import { rpcError } from '@common/utils/rpc.util';
import { isUniqueViolation, runInTransaction } from '../../../common/transaction.util';
import { RoleService } from '../../role/services/role.service';
import { User } from '../entities/user.entity';
import { roleNames, toUserDto } from '../mappers/user.mapper';
import { UserRepository } from '../repositories/user.repository';
import { AdminAction, adminActionError, blockedAdminError } from '../utils/admin-rules.util';
import { buildPagination, likePattern, normalizePaging } from '../utils/user-query.util';
import { AuthorizerClientService } from './authorizer-client.service';
import { UserService } from './user.service';

const INTERNAL_ROLES = [ROLE.ADMIN, ROLE.STAFF];
const ROLE_BY_NAME = { admin: ROLE.ADMIN, staff: ROLE.STAFF } as const;

const toDate = (value: string | undefined): Date | undefined => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/** Quản trị tài khoản nội bộ (mục 6.9 của thiết kế): tạo, sửa, khoá/mở, gán vai trò. */
@Injectable()
export class AdminUserService {
  private readonly logger = new Logger(AdminUserService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
    private readonly roleService: RoleService,
    private readonly authorizer: AuthorizerClientService,
    private readonly kafka: KafkaService,
  ) {}

  /** Danh sách quản trị viên và nhân viên. Khách hàng nằm ở trang của nhân viên (CustomerService). */
  async getList(query: AdminUserListTcpRequest): Promise<AdminUserListResponseDto> {
    const paging = normalizePaging(query.page, query.limit);
    const [users, total] = await this.userRepository.findPage({
      roles: query.role ? [ROLE_BY_NAME[query.role]] : INTERNAL_ROLES,
      searchPattern: likePattern(query.search),
      isBlocked: query.isBlocked,
      createdFrom: toDate(query.dateFrom),
      createdTo: toDate(query.dateTo),
      paging,
    });

    const [internal, admins, staff, customers] = await Promise.all([
      this.userRepository.countAccounts(INTERNAL_ROLES),
      this.userRepository.countAccounts([ROLE.ADMIN]),
      this.userRepository.countAccounts([ROLE.STAFF]),
      this.userRepository.countAccounts([ROLE.CUSTOMER]),
    ]);

    return {
      items: users.map((user) => toUserDto(user)),
      pagination: buildPagination(paging.page, paging.limit, total),
      stats: {
        total: internal.total,
        admins: admins.total,
        staff: staff.total,
        customers: customers.total,
        blocked: internal.blocked,
      },
    };
  }

  /**
   * Tạo quản trị viên hoặc nhân viên. Cùng kiểu saga với đăng ký: tạo ở Keycloak, ghi hồ sơ trong một transaction,
   * ghi lỗi thì xoá tài khoản Keycloak vừa tạo. Tài khoản do quản trị tạo được coi là đã xác thực email.
   */
  async create(input: AdminCreateUserTcpRequest, processId?: string): Promise<UserDto> {
    const email = input.email.trim().toLowerCase();
    const role = ROLE_BY_NAME[input.role];
    if (!role)
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['Vai trò phải là admin hoặc staff.']);
    const isBlocked = input.isBlocked === true;
    // Kiểm trước khi tạo ở Keycloak để không để lại tài khoản Keycloak mồ côi.
    const blockedAdmin = blockedAdminError(role, isBlocked);
    if (blockedAdmin) throw rpcError(blockedAdmin, HttpStatus.BAD_REQUEST);
    if (await this.userRepository.findByEmail(email)) throw rpcError(ERROR_CODE.EMAIL_EXISTS, HttpStatus.CONFLICT);

    const keycloakUserId = await this.authorizer.createUser(
      { email, name: input.name, password: input.password, emailVerified: true, enabled: !isBlocked },
      processId,
    );

    let user: User;
    try {
      user = await runInTransaction(this.dataSource, async (manager) =>
        manager.save(
          manager.create(User, {
            keycloakUserId,
            customerCode: null,
            email,
            name: input.name,
            phone: input.phone || null,
            department: input.department || null,
            isBlocked,
            emailVerified: true,
            roles: [await this.roleService.getByName(role, manager)],
          }),
        ),
      );
    } catch (error) {
      await this.authorizer.bestEffort('Hoàn tác tài khoản Keycloak sau khi lưu hồ sơ lỗi', () =>
        this.authorizer.deleteUser(keycloakUserId, processId),
      );
      if (isUniqueViolation(error)) throw rpcError(ERROR_CODE.EMAIL_EXISTS, HttpStatus.CONFLICT);
      throw error;
    }

    const event: UserRegisteredEvent = {
      userId: String(user.id),
      customerCode: null,
      email: user.email,
      name: user.name,
      phone: user.phone,
      verifyUrl: null,
    };
    await this.kafka.emit(KAFKA_TOPIC.USER_REGISTERED, event, user.email);
    return this.userService.getProfile(user.id);
  }

  /** Nạp người thao tác và tài khoản bị tác động, rồi áp quy tắc ở `adminActionError`. */
  private async authorize(action: AdminAction, actorId: string, targetId: string): Promise<User> {
    const target = await this.userService.requireUser(targetId);
    const actor = String(actorId) === String(target.id) ? target : await this.userService.requireUser(actorId);
    const error = adminActionError(
      action,
      { id: actor.id, roles: roleNames(actor) },
      { id: target.id, roles: roleNames(target) },
    );
    if (error) throw rpcError(error, HttpStatus.FORBIDDEN);
    return target;
  }

  async update(request: AdminUpdateUserTcpRequest, processId?: string): Promise<UserDto> {
    const { changes } = request;
    const target = await this.authorize('update', request.actorId, request.targetId);

    const update: Partial<Pick<User, 'name' | 'phone' | 'department'>> = {};
    if (changes.name !== undefined && changes.name !== target.name) update.name = changes.name;
    if (changes.phone !== undefined && (changes.phone || null) !== target.phone) update.phone = changes.phone || null;
    if (changes.department !== undefined && (changes.department || null) !== target.department) {
      update.department = changes.department || null;
    }

    if (Object.keys(update).length > 0) {
      await this.userRepository.updateFields(target.id, update);
      Object.assign(target, update);
      await this.authorizer.bestEffort('Đồng bộ hồ sơ sang Keycloak', () =>
        update.name !== undefined
          ? this.authorizer.updateUser({ keycloakUserId: target.keycloakUserId, name: target.name }, processId)
          : this.authorizer.invalidate(target.keycloakUserId, processId),
      );
      await this.userService.emitCustomerUpdated(target);
    }

    if (changes.isBlocked !== undefined && changes.isBlocked !== target.isBlocked) {
      return this.setBlocked(
        { actorId: request.actorId, targetId: request.targetId, isBlocked: changes.isBlocked },
        processId,
      );
    }
    return this.userService.getProfile(target.id);
  }

  /**
   * Khoá hoặc mở tài khoản. Keycloak được đổi trước (tắt tài khoản, đăng xuất mọi phiên, xoá đệm xác thực); nếu sau đó
   * ghi database lỗi thì đổi Keycloak về trạng thái cũ, để hai bên không lệch nhau.
   *
   * Ghi database xong thì xoá đệm xác thực LẦN NỮA: lần xoá trong `setEnabled` diễn ra trước khi `is_blocked` đổi, nên
   * một yêu cầu chen vào giữa hai bước sẽ đọc `is_blocked` cũ từ database và lưu lại vào đệm tới hết hạn đệm.
   */
  async setBlocked(request: AdminSetBlockedTcpRequest, processId?: string): Promise<UserDto> {
    const isBlocked = request.isBlocked === true;
    const target = await this.authorize(isBlocked ? 'block' : 'unblock', request.actorId, request.targetId);
    if (target.isBlocked === isBlocked) return this.userService.getProfile(target.id);

    await this.authorizer.setEnabled(target.keycloakUserId, !isBlocked, processId);
    try {
      await this.userRepository.updateFields(target.id, { isBlocked });
    } catch (error) {
      await this.authorizer.bestEffort('Hoàn tác trạng thái tài khoản ở Keycloak', () =>
        this.authorizer.setEnabled(target.keycloakUserId, isBlocked, processId),
      );
      throw error;
    }
    await this.authorizer.bestEffort('Xoá đệm xác thực sau khi ghi trạng thái khoá', () =>
      this.authorizer.invalidate(target.keycloakUserId, processId),
    );
    this.logger.log(`Tài khoản ${target.id} đã được ${isBlocked ? 'khoá' : 'mở khoá'} bởi ${request.actorId}.`);
    return this.userService.getProfile(target.id);
  }

  /** Gán vai trò là thay toàn bộ tập vai trò (và do đó tập quyền) của tài khoản. */
  async assignRole(request: AdminAssignRoleTcpRequest, processId?: string): Promise<UserDto> {
    const role = ROLE_BY_NAME[request.role];
    if (!role)
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['Vai trò phải là admin hoặc staff.']);
    const target = await this.authorize('assign_role', request.actorId, request.targetId);
    const blockedAdmin = blockedAdminError(role, target.isBlocked === true);
    if (blockedAdmin) throw rpcError(blockedAdmin, HttpStatus.CONFLICT);

    await runInTransaction(this.dataSource, async (manager) => {
      const user = await manager.findOneOrFail(User, { where: { id: target.id }, relations: { roles: true } });
      user.roles = [await this.roleService.getByName(role, manager)];
      await manager.save(user);
    });
    // Quyền mới phải có hiệu lực ngay ở yêu cầu kế tiếp, không chờ bộ đệm xác thực hết hạn.
    await this.authorizer.bestEffort('Xoá đệm xác thực sau khi đổi vai trò', () =>
      this.authorizer.invalidate(target.keycloakUserId, processId),
    );
    this.logger.log(`Tài khoản ${target.id} được gán vai trò ${role} bởi ${request.actorId}.`);
    return this.userService.getProfile(target.id);
  }
}
