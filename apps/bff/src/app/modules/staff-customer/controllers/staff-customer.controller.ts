import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import {
  StaffCustomerListQueryDto,
  StaffCustomerListResponseDto,
  StaffCustomerResponseDto,
} from '@common/interfaces/gateway/staff-customer/staff-customer.dto';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { GetOrdersByCustomerTcpRequest } from '@common/interfaces/tcp/contracts/order.contract';
import {
  CustomerDetailTcpRequest,
  CustomerDetailTcpResponse,
  CustomerListTcpRequest,
  CustomerListTcpResponse,
} from '@common/interfaces/tcp/user';
import { tcpCall } from '../../auth/utils/tcp.util';

const { USER, ORDER } = TCP_REQUEST_MESSAGE;

/** Nhân viên xem khách hàng (mục 6.8 của thiết kế): chỉ đọc, không sửa và không khoá được khách. */
@ApiTags('Staff - Customers')
@Controller('staff/customers')
@Authorization({ secured: true })
export class StaffCustomerController {
  constructor(
    @Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient,
    @Inject(TCP_SERVICES.ORDER_SERVICE) private readonly orderClient: TcpClient,
  ) {}

  @Get()
  @Permissions([PERMISSION.CUSTOMER_GET_ALL])
  @ApiOperation({
    summary: 'Danh sách khách hàng: tìm theo email, tên, điện thoại, mã KH; lọc theo bị khoá, đã xác thực email',
  })
  @ApiOkResponse({ type: StaffCustomerListResponseDto })
  async getList(@Query() query: StaffCustomerListQueryDto, @ProcessId() processId: string) {
    const data = await tcpCall<CustomerListTcpResponse, CustomerListTcpRequest>(
      this.userClient,
      USER.CUSTOMER_GET_LIST,
      query,
      processId,
    );
    return new ResponseDto<StaffCustomerListResponseDto>({ data });
  }

  @Get(':id')
  @Permissions([PERMISSION.CUSTOMER_GET_BY_ID])
  @ApiOperation({ summary: 'Chi tiết một khách hàng theo users.id' })
  @ApiOkResponse({ type: StaffCustomerResponseDto })
  async getOne(@Param('id') id: string, @ProcessId() processId: string) {
    const data = await tcpCall<CustomerDetailTcpResponse, CustomerDetailTcpRequest>(
      this.userClient,
      USER.CUSTOMER_GET_ONE,
      { userId: id },
      processId,
    );
    return new ResponseDto<StaffCustomerResponseDto>({ data });
  }

  /**
   * Lịch sử đơn của khách. user-access đổi users.id sang mã KH (và xác nhận đúng là khách hàng), rồi order trả các đơn
   * của mã đó. Dạng dữ liệu đơn hàng do dịch vụ order quy định nên được chuyển nguyên về frontend.
   */
  @Get(':id/orders')
  @Permissions([PERMISSION.CUSTOMER_GET_BY_ID, PERMISSION.ORDER_GET_ALL])
  @ApiOperation({ summary: 'Lịch sử đơn hàng của một khách hàng' })
  @ApiOkResponse({ description: '{ orders } theo dạng đơn hàng của dịch vụ order' })
  async getOrders(@Param('id') id: string, @ProcessId() processId: string) {
    const { customer } = await tcpCall<CustomerDetailTcpResponse, CustomerDetailTcpRequest>(
      this.userClient,
      USER.CUSTOMER_GET_ONE,
      { userId: id },
      processId,
    );
    if (!customer.customerCode) return new ResponseDto<{ orders: unknown[] }>({ data: { orders: [] } });

    const result = await tcpCall<unknown, GetOrdersByCustomerTcpRequest>(
      this.orderClient,
      ORDER.GET_BY_CUSTOMER,
      { customerCode: customer.customerCode },
      processId,
    );
    // Order có thể trả thẳng mảng đơn hoặc đối tượng { orders }; frontend đọc `data.orders`.
    const orders = Array.isArray(result) ? result : ((result as { orders?: unknown[] } | null)?.orders ?? []);
    return new ResponseDto<{ orders: unknown[] }>({ data: { orders } });
  }
}
