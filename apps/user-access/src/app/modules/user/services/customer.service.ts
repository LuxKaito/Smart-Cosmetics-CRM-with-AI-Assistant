import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { ROLE } from '@common/constants/enum/role.enum';
import {
  StaffCustomerListResponseDto,
  StaffCustomerResponseDto,
} from '@common/interfaces/gateway/staff-customer/staff-customer.dto';
import {
  CustomerStatsTcpRequest,
  CustomerStatsTcpResponse,
  CustomerSyncPageTcpRequest,
  CustomerSyncPageTcpResponse,
} from '@common/interfaces/tcp/contracts/user.contract';
import { CustomerListTcpRequest } from '@common/interfaces/tcp/user';
import { rpcError } from '@common/utils/rpc.util';
import { roleNames, toUserDto } from '../mappers/user.mapper';
import { UserRepository } from '../repositories/user.repository';
import { buildPagination, likePattern, normalizePaging } from '../utils/user-query.util';
import { UserService } from './user.service';

const CUSTOMER = [ROLE.CUSTOMER];
const SYNC_PAGE_DEFAULT = 200;
const SYNC_PAGE_MAX = 500;
/** users.id là bigint trả về dạng chuỗi số; giá trị khác bị bỏ để không lọt vào câu truy vấn. */
const NUMERIC_ID = /^\d{1,19}$/;

const toDate = (value: string | undefined): Date | undefined => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
};

/** Nhân viên xem khách hàng (mục 6.8 của thiết kế): chỉ đọc, không sửa và không khoá. */
@Injectable()
export class CustomerService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
  ) {}

  async getList(query: CustomerListTcpRequest): Promise<StaffCustomerListResponseDto> {
    const paging = normalizePaging(query.page, query.limit);
    const [[users, total], counts] = await Promise.all([
      this.userRepository.findPage({
        roles: CUSTOMER,
        searchPattern: likePattern(query.search),
        isBlocked: query.isBlocked,
        emailVerified: query.emailVerified,
        paging,
      }),
      this.userRepository.countAccounts(CUSTOMER),
    ]);

    return {
      items: users.map((user) => toUserDto(user)),
      pagination: buildPagination(paging.page, paging.limit, total),
      stats: {
        total: counts.total,
        active: counts.total - counts.blocked,
        blocked: counts.blocked,
        verified: counts.verified,
        unverified: counts.total - counts.verified,
      },
    };
  }

  async getOne(userId: string): Promise<StaffCustomerResponseDto> {
    const user = await this.userService.requireUser(userId);
    if (!roleNames(user).includes(ROLE.CUSTOMER))
      throw rpcError(ERROR_CODE.INVALID_CUSTOMER_TARGET, HttpStatus.BAD_REQUEST);
    return { customer: await this.userService.toDto(user) };
  }

  /**
   * Một trang khách hàng ở dạng sự kiện customer-updated, cho ai-bridge chạy bù sang chatbot (Task 3.2).
   * Không bao giờ mang cờ emailVerified: chạy bù không được làm thay đổi email nhận thông báo bên chatbot.
   */
  async getSyncPage(request: CustomerSyncPageTcpRequest): Promise<CustomerSyncPageTcpResponse> {
    const limit =
      Number.isInteger(request?.limit) && (request.limit as number) > 0
        ? Math.min(request.limit as number, SYNC_PAGE_MAX)
        : SYNC_PAGE_DEFAULT;
    const afterId = request?.afterId && NUMERIC_ID.test(String(request.afterId)) ? String(request.afterId) : null;
    const users = await this.userRepository.findCustomersAfter(afterId, limit);
    return {
      items: users.map((user) => ({
        customerCode: user.customerCode as string,
        email: user.email,
        name: user.name,
        phone: user.phone ?? null,
      })),
      nextAfterId: users.length === limit ? String(users[users.length - 1].id) : null,
    };
  }

  /** Số liệu khách hàng cho trang thống kê và trang tổng quan của nhân viên. */
  async getStats(request: CustomerStatsTcpRequest): Promise<CustomerStatsTcpResponse> {
    const from = toDate(request?.dateFrom);
    const to = toDate(request?.dateTo);
    const [all, inRange] = await Promise.all([
      this.userRepository.countAccounts(CUSTOMER),
      // Thiếu khoảng ngày thì coi mọi khách hàng là "mới" sẽ gây hiểu nhầm, nên trả 0.
      from || to
        ? this.userRepository.countAccounts(CUSTOMER, from, to)
        : Promise.resolve({ total: 0, blocked: 0, verified: 0 }),
    ]);
    return {
      totalCustomers: all.total,
      newCustomers: inRange.total,
      active: all.total - all.blocked,
      blocked: all.blocked,
      verified: all.verified,
      unverified: all.total - all.verified,
    };
  }
}
