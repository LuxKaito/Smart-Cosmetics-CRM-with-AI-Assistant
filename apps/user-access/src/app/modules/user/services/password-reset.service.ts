import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@common/interfaces/gateway/auth/auth.dto';
import { PasswordResetRequestedEvent } from '@common/interfaces/queue/events.interface';
import {
  ForgotPasswordTcpResponse,
  ResetPasswordTcpRequest,
  ResetPasswordTcpResponse,
} from '@common/interfaces/tcp/user';
import { KafkaService } from '@common/kafka/kafka.service';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { PasswordResetToken } from '../entities/password-reset-token.entity';
import { User } from '../entities/user.entity';
import { UserRepository } from '../repositories/user.repository';
import {
  buildResetUrl,
  generatePasswordResetToken,
  hashPasswordResetToken,
  isPasswordResetTokenUsable,
  PasswordResetDecision,
  PasswordResetLimits,
  passwordResetDecision,
} from '../utils/password-reset.util';
import { AuthorizerClientService } from './authorizer-client.service';
import { UserService } from './user.service';

const HOUR_MS = 60 * 60 * 1000;

/** Kết quả của bước ghi mã trong transaction: mã mới, hoặc lý do không gửi thư. */
type IssueOutcome = { token: string; expiresAt: Date } | { skipped: Exclude<PasswordResetDecision, 'allowed'> };

/**
 * Quên mật khẩu (thiết kế, mục Quên mật khẩu):
 * - `forgotPassword` tạo mã dùng một lần (chỉ lưu băm SHA-256) và phát `password-reset-requested` để mail gửi thư;
 * - `resetPassword` kiểm mã, nhờ authorizer đặt mật khẩu ở Keycloak và đăng xuất mọi phiên, rồi mới đánh dấu mã đã dùng.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly frontendUrl: string;
  private readonly ttlMinutes: number;
  private readonly limits: PasswordResetLimits;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly userRepository: UserRepository,
    private readonly userService: UserService,
    private readonly authorizer: AuthorizerClientService,
    private readonly kafka: KafkaService,
    configService: ConfigService,
  ) {
    this.frontendUrl = configService.getOrThrow<string>('USER_CONFIG.FRONTEND_URL');
    this.ttlMinutes = configService.getOrThrow<number>('USER_CONFIG.PASSWORD_RESET_TTL_MINUTES');
    this.limits = {
      maxPerHour: configService.getOrThrow<number>('USER_CONFIG.PASSWORD_RESET_MAX_PER_HOUR'),
      cooldownSeconds: configService.getOrThrow<number>('USER_CONFIG.PASSWORD_RESET_COOLDOWN_SECONDS'),
    };
  }

  /**
   * Luôn trả cùng một kết quả dù email không tồn tại, tài khoản bị khoá hay vượt giới hạn gửi: không ai dò được email nào
   * đã đăng ký. Trường hợp không gửi chỉ được ghi log (không ghi email). Mã mới làm mã cũ còn hiệu lực mất hiệu lực:
   * chỉ liên kết trong thư mới nhất dùng được.
   */
  async forgotPassword(rawEmail: string, now = new Date()): Promise<ForgotPasswordTcpResponse> {
    const accepted: ForgotPasswordTcpResponse = { accepted: true };
    const email = String(rawEmail ?? '')
      .trim()
      .toLowerCase();
    const user = email ? await this.userRepository.findByEmail(email) : null;
    if (!user) {
      this.logger.debug('Yêu cầu quên mật khẩu cho email không có tài khoản, không gửi thư.');
      return accepted;
    }
    if (user.isBlocked) {
      this.logger.warn(`Yêu cầu quên mật khẩu của tài khoản đã khoá (người dùng ${user.id}), không gửi thư.`);
      return accepted;
    }

    const outcome = await runInTransaction<IssueOutcome>(this.dataSource, async (manager) => {
      // Khoá dòng người dùng: hai yêu cầu đến cùng lúc phải đếm lần lượt, không cùng lọt qua giới hạn.
      await manager.findOne(User, { where: { id: user.id }, lock: { mode: 'pessimistic_write' } });
      const recent = await manager.find(PasswordResetToken, {
        where: { userId: user.id, createdAt: MoreThan(new Date(now.getTime() - HOUR_MS)) },
        order: { createdAt: 'DESC' },
      });
      const decision = passwordResetDecision(
        recent.map((row) => row.createdAt),
        this.limits,
        now,
      );
      if (decision !== 'allowed') return { skipped: decision };

      await manager.update(PasswordResetToken, { userId: user.id, usedAt: IsNull() }, { usedAt: now });
      const secret = generatePasswordResetToken();
      const expiresAt = new Date(now.getTime() + this.ttlMinutes * 60_000);
      await manager.save(
        manager.create(PasswordResetToken, { userId: user.id, tokenHash: secret.tokenHash, expiresAt }),
      );
      return { token: secret.token, expiresAt };
    });

    if ('skipped' in outcome) {
      const reason =
        outcome.skipped === 'cooldown'
          ? `thư trước gửi chưa tới ${this.limits.cooldownSeconds} giây`
          : `đã đủ ${this.limits.maxPerHour} thư trong một giờ`;
      this.logger.warn(`Bỏ qua yêu cầu quên mật khẩu của người dùng ${user.id}: ${reason}.`);
      return accepted;
    }

    const event: PasswordResetRequestedEvent = {
      email: user.email,
      name: user.name,
      resetUrl: buildResetUrl(this.frontendUrl, outcome.token),
      expiresAt: outcome.expiresAt.toISOString(),
    };
    // Phát lỗi thì KafkaService chỉ ghi log: khách không nhận được thư và bấm "Gửi lại" sau 60 giây.
    await this.kafka.emit(KAFKA_TOPIC.PASSWORD_RESET_REQUESTED, event, user.customerCode ?? user.email);
    return accepted;
  }

  /**
   * Đặt lại mật khẩu. Mọi bước nằm trong một transaction giữ khoá dòng mã:
   * 1. mã phải còn hạn, chưa dùng, chủ mã không bị khoá (sai ở bước nào cũng chỉ một lỗi RESET_TOKEN_INVALID);
   * 2. authorizer đặt mật khẩu ở Keycloak, đăng xuất mọi phiên, đặt cờ email đã xác thực;
   * 3. chỉ khi bước 2 xong mới đánh dấu mã đã dùng và `email_verified = true`.
   * Bước 2 lỗi thì transaction rollback, mã vẫn dùng được để thử lại; bước 2 gọi lặp lại được nên thử lại không hại gì.
   * Hai yêu cầu cùng mã đến đồng thời thì yêu cầu sau chờ khoá, rồi thấy mã đã dùng.
   */
  async resetPassword(request: ResetPasswordTcpRequest, processId?: string): Promise<ResetPasswordTcpResponse> {
    const newPassword = String(request?.newPassword ?? '');
    // BFF đã kiểm; kiểm lại để lời gọi TCP thẳng cũng không đặt được mật khẩu sai luật đăng ký.
    if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [
        `newPassword phải dài từ ${PASSWORD_MIN_LENGTH} đến ${PASSWORD_MAX_LENGTH} ký tự.`,
      ]);
    }
    const tokenHash = hashPasswordResetToken(String(request?.token ?? ''));
    const invalid = () => rpcError(ERROR_CODE.RESET_TOKEN_INVALID, HttpStatus.BAD_REQUEST);

    const owner = await runInTransaction(this.dataSource, async (manager) => {
      const row = await manager.findOne(PasswordResetToken, {
        where: { tokenHash },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row || !isPasswordResetTokenUsable(row)) throw invalid();
      const user = await manager.findOne(User, { where: { id: row.userId } });
      if (!user) throw invalid();
      if (user.isBlocked) {
        this.logger.warn(`Từ chối đặt lại mật khẩu: tài khoản đã khoá (người dùng ${user.id}).`);
        throw invalid();
      }

      // Keycloak trước, database sau: lỗi ở đây ném ra khiến transaction rollback, mã chưa bị đánh dấu.
      await this.authorizer.resetPassword(
        { keycloakUserId: user.keycloakUserId, newPassword, markEmailVerified: true },
        processId,
      );

      // Mã này cùng mọi mã khác còn hiệu lực của người dùng: liên kết trong các thư cũ không dùng lại được.
      await manager.update(PasswordResetToken, { userId: user.id, usedAt: IsNull() }, { usedAt: new Date() });
      if (!user.emailVerified) await manager.update(User, { id: user.id }, { emailVerified: true });
      return user;
    });

    if (!owner.emailVerified) {
      // Khách vừa chứng minh có hộp thư (như bấm liên kết xác thực): đồng bộ sang chatbot giống verifyEmail.
      await this.userService.emitCustomerUpdated({ ...owner, emailVerified: true } as User);
    }
    return { passwordReset: true };
  }
}
