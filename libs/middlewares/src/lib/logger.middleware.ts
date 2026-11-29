import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { getProcessId } from '@common/utils/string.util';
import { MetadataKeys } from '@common/constants/common.constant';
import { redactSecrets } from '@common/guards/utils/redact.util';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const startTime = Date.now();
    const { method, originalUrl, body } = req;
    const processId = getProcessId();
    const now = Date.now();

    (req as any)[MetadataKeys.PROCESS_ID] = processId;
    (req as any)[MetadataKeys.START_TIME] = startTime;

    // Che mật khẩu, mã đặt lại mật khẩu, token trong thân yêu cầu (đăng nhập, đăng ký, đặt lại mật khẩu...).
    Logger.log(
      `HTTP >> Start process '${processId}' >> path: '${originalUrl}' >> method: '${method}' at '${now}' >> Input: ${JSON.stringify(redactSecrets(body))}`,
    );

    const originalSend = res.send.bind(res);

    res.send = (body: any) => {
      const durationMs = Date.now() - startTime;
      Logger.log(
        `HTTP >> End process '${processId}' >> path: '${originalUrl}' >> method: '${method}' at '${now}' >> Duration: ${durationMs} ms`,
      );
      return originalSend(body);
    };
    next();
  }
}
