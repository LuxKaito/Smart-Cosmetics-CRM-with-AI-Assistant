import { Controller, Get } from '@nestjs/common';

/** Cổng HTTP nội bộ: chỉ để kiểm tra dịch vụ còn chạy (`GET /api/v1`). */
@Controller()
export class AppController {
  @Get()
  getData(): { service: string; status: string } {
    return { service: 'booking', status: 'ok' };
  }
}
