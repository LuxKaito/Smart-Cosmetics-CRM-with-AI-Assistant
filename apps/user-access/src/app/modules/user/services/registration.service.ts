import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ROLE } from '@common/constants/enum/role.enum';
import { EmailVerificationRequestedEvent, UserRegisteredEvent } from '@common/interfaces/queue/events.interface';
import {
  RegisterTcpRequest,
  RegisterTcpResponse,
  ResendVerificationTcpResponse,
  VerifyEmailTcpResponse,
} from '@common/interfaces/tcp/user';
import { KafkaService } from '@common/kafka/kafka.service';
import { rpcError } from '@common/utils/rpc.util';
import { isUniqueViolation, runInTransaction } from '../../../common/transaction.util';
import { RoleService } from '../../role/services/role.service';
import { EmailVerificationToken } from '../entities/email-verification-token.entity';
import { User } from '../entities/user.entity';
import { UserRepository } from '../repositories/user.repository';
import {
  buildVerifyUrl,
  generateVerificationToken,
  hashVerificationToken,
  verificationExpiry,
  verificationTokenState,
} from '../utils/verification-token.util';
import { AuthorizerClientService } from './authorizer-client.service';
import { UserService } from './user.service';

@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);
  private readonly frontendUrl: string;
  private readonly tokenTtlMinutes: number;
  private readonly resendCooldownSeconds: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
    private readonly roleService: RoleService,
    private readonly authorizer: AuthorizerClientService,
    private readonly kafka: KafkaService,
    configService: ConfigService,
  ) {
    this.frontendUrl = configService.getOrThrow<string>('USER_CONFIG.FRONTEND_URL');
    this.tokenTtlMinutes = configService.getOrThrow<number>('USER_CONFIG.EMAIL_VERIFICATION_TTL_MINUTES');
    this.resendCooldownSeconds = configService.getOrThrow<number>('USER_CONFIG.RESEND_COOLDOWN_SECONDS');
  }

  /**
   * Đăng ký khách hàng (mục 6.1 của thiết kế). Việc đi qua hai dịch vụ nên làm theo kiểu saga:
   * 1. authorizer tạo tài khoản ở Keycloak;
   * 2. một transaction ghi `users`, `user_roles`, `email_verification_tokens`;
   * 3. bước 2 lỗi thì gọi authorizer xoá tài khoản vừa tạo (hoàn tác, gọi lặp lại được) để không còn tài khoản mồ côi;
   * 4. transaction đã commit mới phát user-registered.
   */
  async register(request: RegisterTcpRequest, processId?: string): Promise<RegisterTcpResponse> {
    const email = request.email.trim().toLowerCase();
    const name = request.name.trim();
    if (await this.userRepository.findByEmail(email)) throw rpcError(ERROR_CODE.EMAIL_EXISTS, HttpStatus.CONFLICT);

    const keycloakUserId = await this.authorizer.createUser(
      { email, name, password: request.password, emailVerified: false },
      processId,
    );

    let user: User;
    let token: string;
    try {
      ({ user, token } = await runInTransaction(this.dataSource, async (manager) => {
        const saved = await manager.save(
          manager.create(User, {
            keycloakUserId,
            customerCode: await this.userService.nextCustomerCode(manager),
            email,
            name,
            emailVerified: false,
            roles: [await this.roleService.getByName(ROLE.CUSTOMER, manager)],
          }),
        );
        const verification = generateVerificationToken();
        await manager.save(
          manager.create(EmailVerificationToken, {
            userId: saved.id,
            tokenHash: verification.tokenHash,
            expiresAt: verificationExpiry(this.tokenTtlMinutes),
          }),
        );
        return { user: saved, token: verification.token };
      }));
    } catch (error) {
      await this.authorizer.bestEffort('Hoàn tác tài khoản Keycloak sau khi lưu hồ sơ lỗi', () =>
        this.authorizer.deleteUser(keycloakUserId, processId),
      );
      if (isUniqueViolation(error)) throw rpcError(ERROR_CODE.EMAIL_EXISTS, HttpStatus.CONFLICT);
      throw error;
    }

    const event: UserRegisteredEvent = {
      userId: String(user.id),
      customerCode: user.customerCode,
      email: user.email,
      name: user.name,
      phone: null,
      verifyUrl: buildVerifyUrl(this.frontendUrl, token),
    };
    await this.kafka.emit(KAFKA_TOPIC.USER_REGISTERED, event, user.customerCode ?? undefined);
    return { userId: String(user.id), customerCode: user.customerCode as string };
  }

  /** Xác thực email bằng mã dùng một lần trong liên kết gửi qua thư. */
  async verifyEmail(token: string, processId?: string): Promise<VerifyEmailTcpResponse> {
    const tokenHash = hashVerificationToken(String(token ?? ''));

    const user = await runInTransaction(this.dataSource, async (manager) => {
      // Khoá dòng mã: hai yêu cầu cùng mã đến đồng thời thì chỉ một yêu cầu được dùng.
      const row = await manager.findOne(EmailVerificationToken, {
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });
      const owner = row ? await manager.findOne(User, { where: { id: row.userId } }) : null;
      const state = verificationTokenState(row);

      if (state === 'used' && owner?.emailVerified) return null; // bấm lại liên kết đã dùng: tài khoản đã xác thực, không có gì để làm
      if (state === 'expired') throw rpcError(ERROR_CODE.VERIFICATION_TOKEN_EXPIRED, HttpStatus.BAD_REQUEST);
      if (state !== 'valid' || !row || !owner)
        throw rpcError(ERROR_CODE.INVALID_VERIFICATION_TOKEN, HttpStatus.BAD_REQUEST);

      await manager.update(EmailVerificationToken, { id: row.id }, { usedAt: new Date() });
      await manager.update(User, { id: owner.id }, { emailVerified: true });
      return owner;
    });

    if (user) {
      // Cờ ở Keycloak chỉ để hai bên khớp nhau; việc cho đăng nhập dựa vào `users.email_verified` nên lỗi ở đây không làm hỏng xác thực.
      await this.authorizer.bestEffort('Đánh dấu email đã xác thực ở Keycloak', () =>
        this.authorizer.updateUser({ keycloakUserId: user.keycloakUserId, emailVerified: true }, processId),
      );
      // Chỉ nhánh "vừa xác thực xong" phát tín hiệu này (bấm lại liên kết đã dùng thì user = null, không phát):
      // ai-bridge lấy email vừa xác thực làm email nhận thông báo lịch hẹn của chatbot nếu bên đó chưa có (D1).
      // Phát lỗi không làm hỏng việc xác thực: KafkaService chỉ ghi log.
      await this.userService.emitCustomerUpdated(user, true);
    }
    return { verified: true };
  }

  /**
   * Gửi lại thư xác thực. Luôn trả cùng một kết quả dù email có tồn tại hay không, để không ai dò được
   * email nào đã đăng ký. Mã cũ chưa dùng bị vô hiệu: chỉ liên kết trong thư mới nhất còn hiệu lực.
   */
  async resendVerification(rawEmail: string): Promise<ResendVerificationTcpResponse> {
    const user = await this.userRepository.findByEmail(String(rawEmail ?? ''));
    if (!user || user.emailVerified || user.isBlocked) return { sent: true };

    const token = await runInTransaction(this.dataSource, async (manager) => {
      const latest = await manager.findOne(EmailVerificationToken, {
        where: { userId: user.id },
        order: { createdAt: 'DESC' },
      });
      // Chống gửi dồn dập: vừa gửi xong thì bỏ qua, người dùng dùng thư vừa nhận.
      if (latest && Date.now() - latest.createdAt.getTime() < this.resendCooldownSeconds * 1000) return null;

      await manager.update(EmailVerificationToken, { userId: user.id, usedAt: IsNull() }, { usedAt: new Date() });
      const verification = generateVerificationToken();
      await manager.save(
        manager.create(EmailVerificationToken, {
          userId: user.id,
          tokenHash: verification.tokenHash,
          expiresAt: verificationExpiry(this.tokenTtlMinutes),
        }),
      );
      return verification.token;
    });

    if (token) {
      const event: EmailVerificationRequestedEvent = {
        email: user.email,
        name: user.name,
        verifyUrl: buildVerifyUrl(this.frontendUrl, token),
      };
      await this.kafka.emit(KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED, event, user.customerCode ?? user.email);
    } else {
      this.logger.debug('Bỏ qua yêu cầu gửi lại thư xác thực vì vừa gửi.');
    }
    return { sent: true };
  }
}
