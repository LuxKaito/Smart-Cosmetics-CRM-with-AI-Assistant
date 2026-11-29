import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import { FlashSaleCurrentTcpResponse } from '@common/interfaces/tcp/flash-sale';
import { FlashSaleService } from '../services/flash-sale.service';

// Khai rõ Transport.TCP: catalog là ứng dụng hybrid (TCP + Kafka); handler không khai transport sẽ bị gắn vào
// cả server Kafka và biến thành một topic.
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class FlashSaleController {
  constructor(private readonly flashSaleService: FlashSaleService) {}

  @MessagePattern(TCP_REQUEST_MESSAGE.FLASH_SALE.GET_CURRENT, Transport.TCP)
  async getCurrent(): Promise<Response<FlashSaleCurrentTcpResponse>> {
    return Response.success(await this.flashSaleService.getCurrent());
  }
}
