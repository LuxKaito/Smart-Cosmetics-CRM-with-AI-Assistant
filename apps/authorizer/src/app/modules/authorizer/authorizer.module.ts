import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { GRPC_SERVICES, GrpcProvider } from '@common/configuration/grpc.config';
import { RedisProvider } from '@common/configuration/redis.config';
import { SecureTcpLoggingInterceptor } from '@common/guards/secure-tcp-logging.interceptor';
import { KeycloakController } from '../keycloak/controllers/keycloak.controller';
import { KeycloakHttpService } from '../keycloak/services/keycloak-http.service';
import { AuthorizerGrpcController } from './controllers/authorizer-grpc.controller';
import { AuthorizerController } from './controllers/authorizer.controller';
import { AuthorizerService } from './services/authorizer.service';
import { SessionRevocationService } from './services/session-revocation.service';
import { TokenVerifierService } from './services/token-verifier.service';

@Module({
  imports: [RedisProvider, ClientsModule.registerAsync([GrpcProvider(GRPC_SERVICES.USER_ACCESS_SERVICE)])],
  controllers: [AuthorizerController, AuthorizerGrpcController, KeycloakController],
  providers: [
    AuthorizerService,
    TokenVerifierService,
    SessionRevocationService,
    KeycloakHttpService,
    SecureTcpLoggingInterceptor,
  ],
})
export class AuthorizerModule {}
