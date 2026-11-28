import { ConfigService } from '@nestjs/config';
import { ClientsProviderAsyncOptions, TcpClientOptions, Transport } from '@nestjs/microservices';
import { IsNotEmpty, IsObject } from 'class-validator';

export enum TCP_SERVICES {
  ORDER_SERVICE = 'TCP_ORDER_SERVICE',
  CATALOG_SERVICE = 'TCP_CATALOG_SERVICE',
  USER_ACCESS_SERVICE = 'TCP_USER_ACCESS_SERVICE',
  AUTHORIZER_SERVICE = 'TCP_AUTHORIZER_SERVICE',
  PDF_GENERATOR_SERVICE = 'TCP_PDF_GENERATOR_SERVICE',
  MEDIA_SERVICE = 'TCP_MEDIA_SERVICE',
  BOOKING_SERVICE = 'TCP_BOOKING_SERVICE',
}

/** Cổng TCP mặc định của từng dịch vụ khi không khai biến môi trường. */
const DEFAULT_TCP_PORTS: Record<TCP_SERVICES, number> = {
  [TCP_SERVICES.ORDER_SERVICE]: 4401,
  [TCP_SERVICES.CATALOG_SERVICE]: 4402,
  [TCP_SERVICES.USER_ACCESS_SERVICE]: 4403,
  [TCP_SERVICES.AUTHORIZER_SERVICE]: 4404,
  [TCP_SERVICES.PDF_GENERATOR_SERVICE]: 4405,
  [TCP_SERVICES.MEDIA_SERVICE]: 4406,
  [TCP_SERVICES.BOOKING_SERVICE]: 4407,
};

export class TcpConfiguration {
  @IsNotEmpty()
  @IsObject()
  TCP_ORDER_SERVICE: TcpClientOptions;

  @IsNotEmpty()
  @IsObject()
  TCP_CATALOG_SERVICE: TcpClientOptions;

  @IsNotEmpty()
  @IsObject()
  TCP_USER_ACCESS_SERVICE: TcpClientOptions;

  @IsNotEmpty()
  @IsObject()
  TCP_AUTHORIZER_SERVICE: TcpClientOptions;

  @IsNotEmpty()
  @IsObject()
  TCP_PDF_GENERATOR_SERVICE: TcpClientOptions;

  @IsNotEmpty()
  @IsObject()
  TCP_MEDIA_SERVICE: TcpClientOptions;

  /** Lịch hẹn tư vấn: `BOOKING_SERVICE_HOST`, `TCP_BOOKING_SERVICE_PORT` (mặc định 4407). */
  @IsNotEmpty()
  @IsObject()
  TCP_BOOKING_SERVICE: TcpClientOptions;

  constructor() {
    // Biến môi trường: `<KEY>_HOST` (vd. ORDER_SERVICE_HOST) và `<VALUE>_PORT` (vd. TCP_ORDER_SERVICE_PORT).
    Object.entries(TCP_SERVICES).forEach(([key, serviceName]) => {
      const host = process.env[`${key}_HOST`] || 'localhost';
      const port = Number(process.env[`${serviceName}_PORT`]) || DEFAULT_TCP_PORTS[serviceName];
      this[serviceName] = TcpConfiguration.setValue(port, host);
    });
  }

  static setValue(port: number, host: string): TcpClientOptions {
    return {
      transport: Transport.TCP,
      options: { host, port },
    };
  }
}

/** Đăng ký client TCP tới một dịch vụ: `ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.X)])`. */
export function TcpProvider(serviceName: keyof TcpConfiguration): ClientsProviderAsyncOptions {
  return {
    name: serviceName,
    inject: [ConfigService],
    useFactory: (configService: ConfigService) => {
      return configService.get(`TCP_SERV.${serviceName}`) as TcpClientOptions;
    },
  };
}

/**
 * Tuỳ chọn để một dịch vụ MỞ cổng TCP của chính nó trong main.ts:
 * `app.connectMicroservice(tcpServerOptions(config.TCP_SERV, TCP_SERVICES.ORDER_SERVICE))`.
 * Luôn nghe trên 0.0.0.0 để chạy được cả trên máy lẫn trong container.
 */
export function tcpServerOptions(config: TcpConfiguration, serviceName: TCP_SERVICES) {
  return {
    transport: Transport.TCP as const,
    options: { host: '0.0.0.0', port: config[serviceName].options?.port ?? DEFAULT_TCP_PORTS[serviceName] },
  };
}
