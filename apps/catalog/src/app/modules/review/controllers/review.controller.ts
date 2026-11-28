import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  ReviewCreateTcpRequest,
  ReviewCreateTcpResponse,
  ReviewListTcpRequest,
  ReviewListTcpResponse,
} from '@common/interfaces/tcp/review';
import { ReviewService } from '../services/review.service';

@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.REVIEW.GET_BY_PRODUCT, Transport.TCP)
  async getByProduct(@RequestParams() request: ReviewListTcpRequest): Promise<Response<ReviewListTcpResponse>> {
    return Response.success(await this.reviewService.getByProduct(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.REVIEW.CREATE, Transport.TCP)
  async create(@RequestParams() request: ReviewCreateTcpRequest): Promise<Response<ReviewCreateTcpResponse>> {
    return Response.success(await this.reviewService.create(request));
  }
}
