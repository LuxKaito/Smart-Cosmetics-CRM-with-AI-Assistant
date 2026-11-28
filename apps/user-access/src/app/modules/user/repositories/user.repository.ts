import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { ROLE } from '@common/constants/enum/role.enum';
import { User } from '../entities/user.entity';
import { Paging } from '../utils/user-query.util';

export interface UserListFilter {
  /** Người dùng phải có ít nhất một trong các vai trò này. */
  roles: ROLE[];
  /** Mẫu LIKE đã viết thường và vô hiệu ký tự đại diện (xem `likePattern`). */
  searchPattern?: string | null;
  isBlocked?: boolean;
  emailVerified?: boolean;
  createdFrom?: Date;
  createdTo?: Date;
  paging: Paging;
}

export interface AccountCounts {
  total: number;
  blocked: number;
  verified: number;
}

const AUTH_RELATIONS = { roles: { permissions: true } } as const;
const PROFILE_RELATIONS = { roles: { permissions: true }, shippingAddresses: true } as const;

/** Điều kiện "có một trong các vai trò". Dùng EXISTS thay cho JOIN để mỗi người dùng chỉ ra một dòng (phân trang đúng). */
const HAS_ROLE = `EXISTS (
  SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
  WHERE ur.user_id = u.id AND r.name IN (:...roles)
)`;

@Injectable()
export class UserRepository {
  constructor(@InjectRepository(User) private readonly repository: Repository<User>) {}

  /**
   * Một trang khách hàng (có mã KH, kể cả bị khoá) theo khoá chính tăng dần, cho ai-bridge chạy bù sang chatbot.
   * Phân trang theo khoá thay vì OFFSET để khách đăng ký giữa lúc đang chạy không làm lệch hay lặp trang.
   */
  findCustomersAfter(afterId: string | null, limit: number): Promise<User[]> {
    const query = this.repository
      .createQueryBuilder('u')
      .where('u.customerCode IS NOT NULL')
      .orderBy('u.id', 'ASC')
      .limit(limit);
    if (afterId) query.andWhere('u.id > :afterId', { afterId });
    return query.getMany();
  }

  /** Người dùng cùng vai trò và quyền, đủ để xác thực. */
  findByKeycloakId(keycloakUserId: string): Promise<User | null> {
    return this.repository.findOne({ where: { keycloakUserId }, relations: AUTH_RELATIONS });
  }

  /** Người dùng cùng vai trò, quyền và địa chỉ giao hàng. */
  findProfileById(id: string, manager?: EntityManager): Promise<User | null> {
    // Khoá chính là bigint: chuỗi không phải số sẽ làm PostgreSQL báo lỗi cú pháp, nên chặn ngay ở đây.
    if (!/^\d{1,18}$/.test(String(id))) return Promise.resolve(null);
    const repository = manager ? manager.getRepository(User) : this.repository;
    return repository.findOne({ where: { id: String(id) }, relations: PROFILE_RELATIONS });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.repository.findOne({ where: { email: email.trim().toLowerCase() }, relations: AUTH_RELATIONS });
  }

  findByCustomerCodes(customerCodes: string[]): Promise<User[]> {
    if (customerCodes.length === 0) return Promise.resolve([]);
    return this.repository.find({ where: { customerCode: In(customerCodes) } });
  }

  async updateFields(
    id: string,
    changes: Partial<
      Pick<
        User,
        'name' | 'phone' | 'department' | 'isBlocked' | 'emailVerified' | 'lastLoginAt' | 'keycloakUserId' | 'avatarUrl'
      >
    >,
  ): Promise<void> {
    if (Object.keys(changes).length > 0) await this.repository.update({ id }, changes);
  }

  private applyFilter(
    query: SelectQueryBuilder<User>,
    filter: Omit<UserListFilter, 'paging'>,
  ): SelectQueryBuilder<User> {
    query.where(HAS_ROLE, { roles: filter.roles });
    if (filter.searchPattern) {
      query.andWhere(
        `(lower(u.email) LIKE :search ESCAPE '\\' OR lower(u.name) LIKE :search ESCAPE '\\'
          OR u.phone LIKE :search ESCAPE '\\' OR lower(u.customerCode) LIKE :search ESCAPE '\\')`,
        { search: filter.searchPattern },
      );
    }
    if (filter.isBlocked !== undefined) query.andWhere('u.isBlocked = :isBlocked', { isBlocked: filter.isBlocked });
    if (filter.emailVerified !== undefined)
      query.andWhere('u.emailVerified = :emailVerified', { emailVerified: filter.emailVerified });
    if (filter.createdFrom) query.andWhere('u.createdAt >= :createdFrom', { createdFrom: filter.createdFrom });
    if (filter.createdTo) query.andWhere('u.createdAt <= :createdTo', { createdTo: filter.createdTo });
    return query;
  }

  /**
   * Một trang người dùng và tổng số khớp bộ lọc. Hai bước: (1) lọc và cắt trang trên bảng `users` để lấy id,
   * (2) nạp đủ vai trò, quyền, địa chỉ của đúng các id đó; nếu join ngay ở bước 1 thì `LIMIT` cắt theo dòng join.
   */
  async findPage(filter: UserListFilter): Promise<[User[], number]> {
    const base = this.applyFilter(this.repository.createQueryBuilder('u'), filter);
    const total = await base.getCount();
    if (total === 0) return [[], 0];

    const rows = await base
      .select('u.id', 'id')
      .orderBy('u.createdAt', 'DESC')
      .addOrderBy('u.id', 'DESC')
      .offset(filter.paging.skip)
      .limit(filter.paging.limit)
      .getRawMany<{ id: string }>();
    const ids = rows.map((row) => String(row.id));
    if (ids.length === 0) return [[], total];

    const users = await this.repository.find({ where: { id: In(ids) }, relations: PROFILE_RELATIONS });
    const order = new Map(ids.map((id, index) => [id, index]));
    users.sort((a, b) => (order.get(String(a.id)) ?? 0) - (order.get(String(b.id)) ?? 0));
    return [users, total];
  }

  /** Số tài khoản có một trong các vai trò, tách theo tình trạng; có thể giới hạn theo ngày tạo. */
  async countAccounts(roles: ROLE[], createdFrom?: Date, createdTo?: Date): Promise<AccountCounts> {
    const row = await this.applyFilter(this.repository.createQueryBuilder('u'), { roles, createdFrom, createdTo })
      .select('COUNT(*)', 'total')
      .addSelect('COUNT(*) FILTER (WHERE u.isBlocked)', 'blocked')
      .addSelect('COUNT(*) FILTER (WHERE u.emailVerified)', 'verified')
      .getRawOne<{ total: string; blocked: string; verified: string }>();
    return { total: Number(row?.total ?? 0), blocked: Number(row?.blocked ?? 0), verified: Number(row?.verified ?? 0) };
  }
}
