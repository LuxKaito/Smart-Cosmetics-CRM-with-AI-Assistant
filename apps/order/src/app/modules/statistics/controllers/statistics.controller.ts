import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  StatisticsOverviewTcpRequest,
  StatisticsOverviewTcpResponse,
  StatisticsYearlyTcpRequest,
  StatisticsYearlyTcpResponse,
} from '@common/interfaces/tcp/statistics';
import { StatisticsService } from '../services/statistics.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.STATISTICS.GET_OVERVIEW)
  async getOverview(
    @RequestParams() request: StatisticsOverviewTcpRequest,
  ): Promise<Response<StatisticsOverviewTcpResponse>> {
    return Response.success(await this.statisticsService.getOverview(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.STATISTICS.GET_YEARLY)
  async getYearly(
    @RequestParams() request: StatisticsYearlyTcpRequest,
  ): Promise<Response<StatisticsYearlyTcpResponse>> {
    return Response.success(await this.statisticsService.getYearly(request));
  }
}
