import { Injectable } from '@nestjs/common';

/**
 * Đồng hồ của dịch vụ. Mọi luật theo thời gian (đặt trước bao lâu, nhắc lịch, chốt kết quả) đọc giờ qua đây để bộ test
 * thay bằng đồng hồ cố định.
 */
export abstract class Clock {
  abstract now(): Date;
}

@Injectable()
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
