import { DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientKafka, ClientsModule, Transport } from '@nestjs/microservices';
import { hostname } from 'os';
import { KAFKA_CLIENT } from '@common/constants/enum/kafka.enum';
import { KafkaService } from './kafka.service';

/**
 * Module phát sự kiện Kafka dùng chung. Mỗi dịch vụ phát gọi KafkaModule.register(KAFKA_CLIENT.<tên>) một lần
 * ở AppModule rồi inject KafkaService ở bất cứ đâu. Dịch vụ phải có KAFKA_CONFIG = new KafkaConfiguration()
 * trong lớp Configuration của mình.
 */
@Module({})
export class KafkaModule {
  static register(clientName: KAFKA_CLIENT): DynamicModule {
    return {
      module: KafkaModule,
      global: true,
      imports: [
        ClientsModule.registerAsync([
          {
            name: clientName,
            inject: [ConfigService],
            useFactory: (configService: ConfigService) => ({
              transport: Transport.KAFKA,
              options: {
                client: {
                  clientId: clientName + '-' + hostname(),
                  brokers: configService.get<string[]>('KAFKA_CONFIG.BROKERS') ?? ['localhost:9092'],
                },
                producerOnlyMode: true,
              },
            }),
          },
        ]),
      ],
      providers: [
        {
          provide: KafkaService,
          inject: [clientName],
          useFactory: (client: ClientKafka) => new KafkaService(client),
        },
      ],
      exports: [KafkaService],
    };
  }
}
