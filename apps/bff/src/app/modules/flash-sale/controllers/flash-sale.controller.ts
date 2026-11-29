import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { FlashSaleCurrentResponseDto } from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { FlashSaleCurrentTcpResponse } from '@common/interfaces/tcp/flash-sale';

/** Flash sale công khai cho trang chủ. Frontend gọi phía trình duyệt, không cache, và tính lệch giờ theo `server_time`. */
@ApiTags('Flash Sale')
@Controller('flash-sales')
export class FlashSaleController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get('current')
  @ApiOperation({
    summary:
      'Đợt flash sale đang chạy kết thúc sớm nhất (không có thì đợt sắp diễn ra gần nhất trong 7 ngày), kèm giờ máy chủ',
  })
  @ApiOkResponse({ type: FlashSaleCurrentResponseDto })
  getCurrent(@ProcessId() processId: string) {
    return this.catalogClient
      .send<FlashSaleCurrentTcpResponse, undefined>(TCP_REQUEST_MESSAGE.FLASH_SALE.GET_CURRENT, { processId })
      .pipe(map((response) => new ResponseDto<FlashSaleCurrentResponseDto>({ data: response.data })));
  }
}
