import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { StaffOverviewResponseDto } from '@common/interfaces/gateway/statistics/statistics.dto';
import { OverviewSourcesService } from '../../admin-overview/services/overview-sources.service';

/** Tổng quan của nhân viên (mục 6.8): số đơn theo nhóm trạng thái (order) và số khách theo tình trạng (user-access). */
@ApiTags('Staff Overview')
@Controller('staff/overview')
@Authorization({ secured: true })
@Permissions([PERMISSION.ORDER_GET_ALL])
export class StaffOverviewController {
  constructor(private readonly sources: OverviewSourcesService) {}

  @Get()
  @ApiOperation({ summary: 'Số đơn theo nhóm trạng thái và số khách theo tình trạng tài khoản' })
  @ApiOkResponse({ type: StaffOverviewResponseDto })
  async get(@ProcessId() processId: string): Promise<ResponseDto<StaffOverviewResponseDto>> {
    // Các số về khách tính trên toàn bộ khách (contracts/user.contract.ts); khoảng ngày chỉ ảnh hưởng newCustomers.
    const now = new Date().toISOString();
    const [orders, customers] = await Promise.all([
      this.sources.orderStatusCounts({}, processId),
      this.sources.customerStats({ dateFrom: now, dateTo: now }, processId),
    ]);
    const data: StaffOverviewResponseDto = {
      orders,
      customers: {
        total: customers?.totalCustomers ?? 0,
        active: customers?.active ?? 0,
        blocked: customers?.blocked ?? 0,
        verified: customers?.verified ?? 0,
        unverified: customers?.unverified ?? 0,
      },
      unavailable: customers ? [] : ['user-access'],
    };
    return new ResponseDto<StaffOverviewResponseDto>({ data });
  }
}
