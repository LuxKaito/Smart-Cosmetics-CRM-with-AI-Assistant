import { Controller, Get } from '@nestjs/common';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { AppService } from './app.service';

@Controller('app')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getData() {
    return new ResponseDto({ data: this.appService.getData() });
  }
}
