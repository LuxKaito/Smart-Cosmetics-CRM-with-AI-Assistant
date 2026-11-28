import { Body, Controller, Get, HttpStatus, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AdminAssignRoleRequestDto,
  AdminBlockUserRequestDto,
  AdminCreateUserRequestDto,
  AdminUpdateUserRequestDto,
  AdminUserListQueryDto,
  AdminUserListResponseDto,
} from '@common/interfaces/gateway/admin-user/admin-user.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { UserResponseDto } from '@common/interfaces/gateway/user/user.dto';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  AdminAssignRoleTcpRequest,
  AdminCreateUserTcpRequest,
  AdminSetBlockedTcpRequest,
  AdminUpdateUserTcpRequest,
  AdminUserListTcpRequest,
  AdminUserListTcpResponse,
  UserTcpResponse,
} from '@common/interfaces/tcp/user';
import { tcpCall } from '../../auth/utils/tcp.util';

const { USER } = TCP_REQUEST_MESSAGE;

/**
 * Quản trị tài khoản nội bộ (mục 6.9 của thiết kế). Mỗi API khai quyền cần có; quy tắc "không tự khoá mình, không sửa
 * quản trị viên khác" do user-access áp dụng dựa trên `actorId` lấy từ token.
 */
@ApiTags('Admin - Users')
@Controller('admin/users')
@Authorization({ secured: true })
export class AdminUserController {
  constructor(@Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient) {}

  @Get()
  @Permissions([PERMISSION.USER_GET_ALL])
  @ApiOperation({ summary: 'Danh sách quản trị viên và nhân viên, có tìm kiếm, lọc, phân trang và số liệu tổng' })
  @ApiOkResponse({ type: AdminUserListResponseDto })
  async getList(@Query() query: AdminUserListQueryDto, @ProcessId() processId: string) {
    const data = await tcpCall<AdminUserListTcpResponse, AdminUserListTcpRequest>(
      this.userClient,
      USER.ADMIN_GET_LIST,
      query,
      processId,
    );
    return new ResponseDto<AdminUserListResponseDto>({ data });
  }

  @Post()
  @Permissions([PERMISSION.USER_CREATE])
  @ApiOperation({ summary: 'Tạo tài khoản quản trị viên hoặc nhân viên (đã xác thực email sẵn)' })
  @ApiCreatedResponse({ type: UserResponseDto })
  async create(@Body() body: AdminCreateUserRequestDto, @ProcessId() processId: string) {
    const data = await tcpCall<UserTcpResponse, AdminCreateUserTcpRequest>(
      this.userClient,
      USER.ADMIN_CREATE,
      body,
      processId,
    );
    return new ResponseDto<UserResponseDto>({ data, statusCode: HttpStatus.CREATED });
  }

  @Patch(':id')
  @Permissions([PERMISSION.USER_UPDATE])
  @ApiOperation({ summary: 'Sửa tên, điện thoại, phòng ban của một tài khoản' })
  @ApiOkResponse({ type: UserResponseDto })
  async update(
    @Param('id') id: string,
    @Body() body: AdminUpdateUserRequestDto,
    @UserData() actor: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    // Khoá và mở khoá cần quyền riêng (user.block); không cho đi nhờ qua API sửa hồ sơ.
    const { isBlocked, ...changes } = body;
    let data = await tcpCall<UserTcpResponse, AdminUpdateUserTcpRequest>(
      this.userClient,
      USER.ADMIN_UPDATE,
      { actorId: actor.id, targetId: id, changes },
      processId,
    );
    if (isBlocked !== undefined && actor.permissions.includes(PERMISSION.USER_BLOCK)) {
      data = await tcpCall<UserTcpResponse, AdminSetBlockedTcpRequest>(
        this.userClient,
        USER.ADMIN_SET_BLOCKED,
        { actorId: actor.id, targetId: id, isBlocked },
        processId,
      );
    }
    return new ResponseDto<UserResponseDto>({ data });
  }

  @Patch(':id/block')
  @Permissions([PERMISSION.USER_BLOCK])
  @ApiOperation({ summary: 'Khoá hoặc mở khoá một tài khoản; khoá thì mọi phiên của tài khoản đó bị đăng xuất' })
  @ApiOkResponse({ type: UserResponseDto })
  async setBlocked(
    @Param('id') id: string,
    @Body() body: AdminBlockUserRequestDto,
    @UserData() actor: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<UserTcpResponse, AdminSetBlockedTcpRequest>(
      this.userClient,
      USER.ADMIN_SET_BLOCKED,
      { actorId: actor.id, targetId: id, isBlocked: body.isBlocked },
      processId,
    );
    return new ResponseDto<UserResponseDto>({ data });
  }

  @Patch(':id/role')
  @Permissions([PERMISSION.USER_ASSIGN_ROLE])
  @ApiOperation({ summary: 'Gán vai trò admin hoặc staff; quyền mới có hiệu lực ngay' })
  @ApiOkResponse({ type: UserResponseDto })
  async assignRole(
    @Param('id') id: string,
    @Body() body: AdminAssignRoleRequestDto,
    @UserData() actor: AuthorizedUser,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<UserTcpResponse, AdminAssignRoleTcpRequest>(
      this.userClient,
      USER.ADMIN_ASSIGN_ROLE,
      { actorId: actor.id, targetId: id, role: body.role },
      processId,
    );
    return new ResponseDto<UserResponseDto>({ data });
  }
}
