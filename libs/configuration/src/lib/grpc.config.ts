import { ConfigModule, ConfigType, registerAs } from '@nestjs/config';
import { ClientsProviderAsyncOptions, GrpcOptions, Transport } from '@nestjs/microservices';
import { IsNotEmpty, IsObject } from 'class-validator';
import { existsSync } from 'fs';
import { join } from 'path';

export enum GRPC_SERVICES {
  AUTHORIZER_SERVICE = 'GRPC_AUTHORIZER_SERVICE',
  USER_ACCESS_SERVICE = 'GRPC_USER_ACCESS_SERVICE',
}

/** Cổng gRPC mặc định khi không khai `GRPC_<DỊCH VỤ>_PORT`. */
const DEFAULT_GRPC_PORTS: Record<GRPC_SERVICES, number> = {
  [GRPC_SERVICES.AUTHORIZER_SERVICE]: 5100,
  [GRPC_SERVICES.USER_ACCESS_SERVICE]: 5101,
};

/** Thư mục con trong `libs/interfaces/src/lib/proto` và tên file proto của từng dịch vụ. */
const PROTO_FILES: Record<GRPC_SERVICES, { folder: string; file: string }> = {
  [GRPC_SERVICES.AUTHORIZER_SERVICE]: { folder: 'authorizer', file: 'authorizer.proto' },
  [GRPC_SERVICES.USER_ACCESS_SERVICE]: { folder: 'user-access', file: 'user-access.proto' },
};

/** Thư mục proto trong mã nguồn, tính từ thư mục gốc workspace. */
export const PROTO_SOURCE_DIR = join('libs', 'interfaces', 'src', 'lib', 'proto');

/**
 * Các nơi có thể chứa file proto lúc chạy, theo thứ tự ưu tiên:
 * 1. `GRPC_PROTO_DIR` (đặt trong Docker khi image không chép proto vào cạnh main.js);
 * 2. `<thư mục chứa main.js>/proto` (webpack của authorizer và user-access chép proto vào đây);
 * 3. thư mục mã nguồn tính từ thư mục đang chạy (BFF chạy bằng `nx serve` từ gốc workspace, webpack của BFF không chép proto).
 */
export const protoPathCandidates = (
  service: GRPC_SERVICES,
  env: Record<string, string | undefined> = process.env,
  bundleDir: string = __dirname,
  cwd: string = process.cwd(),
): string[] => {
  const { folder, file } = PROTO_FILES[service];
  const candidates: string[] = [];
  const custom = env['GRPC_PROTO_DIR'];
  if (custom) candidates.push(join(custom, file), join(custom, folder, file));
  candidates.push(join(bundleDir, 'proto', file), join(cwd, PROTO_SOURCE_DIR, folder, file));
  return candidates;
};

/** Đường dẫn đầu tiên tồn tại; không có cái nào thì trả ứng viên cuối để thông báo lỗi của proto-loader nêu rõ đường dẫn. */
export const resolveProtoPath = (service: GRPC_SERVICES, exists: (path: string) => boolean = existsSync): string => {
  const candidates = protoPathCandidates(service);
  return candidates.find((path) => exists(path)) ?? candidates[candidates.length - 1];
};

export type GrpcServiceOptions = GrpcOptions & { name: GRPC_SERVICES };

export class GrpcConfiguration {
  @IsNotEmpty()
  @IsObject()
  GRPC_AUTHORIZER_SERVICE: GrpcServiceOptions;

  @IsNotEmpty()
  @IsObject()
  GRPC_USER_ACCESS_SERVICE: GrpcServiceOptions;

  constructor() {
    // Biến môi trường: `<KEY>_HOST` (dùng chung với TCP, vd. AUTHORIZER_SERVICE_HOST) và `<VALUE>_PORT` (vd. GRPC_AUTHORIZER_SERVICE_PORT).
    Object.entries(GRPC_SERVICES).forEach(([key, serviceName]) => {
      const host = process.env[`${key}_HOST`] || 'localhost';
      const port = Number(process.env[`${serviceName}_PORT`]) || DEFAULT_GRPC_PORTS[serviceName];
      this[serviceName] = GrpcConfiguration.setValue(serviceName, host, port);
    });
  }

  static setValue(serviceName: GRPC_SERVICES, host: string, port: number): GrpcServiceOptions {
    return {
      name: serviceName,
      transport: Transport.GRPC,
      options: {
        package: serviceName,
        protoPath: resolveProtoPath(serviceName),
        url: `${host}:${port}`,
        // keepCase: giữ tên trường camelCase như trong file proto. defaults + arrays: proto3 không gửi giá trị mặc định
        // (false, chuỗi rỗng, mảng rỗng) qua mạng, hai tuỳ chọn này điền lại để bên nhận luôn thấy đủ trường.
        loader: { keepCase: true, longs: Number, defaults: true, arrays: true },
      },
    };
  }
}

/** Dùng cho module không sở hữu lớp Configuration của ứng dụng (ví dụ libs/guards chạy trong BFF). */
export const grpcConfig = registerAs('GRPC_SERV', () => new GrpcConfiguration());

/** Đăng ký client gRPC tới một dịch vụ: `ClientsModule.registerAsync([GrpcProvider(GRPC_SERVICES.X)])`. */
export function GrpcProvider(serviceName: GRPC_SERVICES): ClientsProviderAsyncOptions {
  return {
    name: serviceName,
    imports: [ConfigModule.forFeature(grpcConfig)],
    inject: [grpcConfig.KEY],
    useFactory: (config: ConfigType<typeof grpcConfig>) => config[serviceName],
  };
}

/**
 * Tuỳ chọn để một dịch vụ MỞ cổng gRPC của chính nó trong main.ts:
 * `app.connectMicroservice(grpcServerOptions(config.GRPC_SERV, GRPC_SERVICES.AUTHORIZER_SERVICE))`.
 * Luôn nghe trên 0.0.0.0 để chạy được cả trên máy lẫn trong container.
 */
export function grpcServerOptions(config: GrpcConfiguration, serviceName: GRPC_SERVICES): GrpcOptions {
  const { options } = config[serviceName];
  const port = Number(String(options.url).split(':').pop()) || DEFAULT_GRPC_PORTS[serviceName];
  return { transport: Transport.GRPC, options: { ...options, url: `0.0.0.0:${port}` } };
}
