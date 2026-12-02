import { Injectable } from '@nestjs/common';

/** `GET /api/v1/app`: healthcheck của BFF (docker-compose.prod.yaml). */
@Injectable()
export class AppService {
  getData(): { message: string } {
    return { message: 'Hello API' };
  }
}
