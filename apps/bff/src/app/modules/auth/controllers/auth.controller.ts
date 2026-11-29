import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Query,
  Redirect,
  Req,
  Res,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ApiCreatedResponse, ApiFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { firstValueFrom, timeout } from 'rxjs';
import { clientIp } from '@common/configuration/proxy.util';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { CookieNames } from '@common/constants/common.constant';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthCacheService } from '@common/guards/auth-cache.service';
import { LoginThrottle } from '@common/guards/throttle.decorator';
import { extractAccessToken } from '@common/guards/utils/access-decision.util';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  ChangePasswordRequestDto,
  ChangePasswordResponseDto,
  ForgotPasswordRequestDto,
  GoogleCallbackQueryDto,
  LoginRequestDto,
  LoginResponseDto,
  LogoutResponseDto,
  MessageResponseDto,
  RefreshRequestDto,
  RegisterRequestDto,
  ResendVerificationRequestDto,
  ResetPasswordRequestDto,
  ResetPasswordResponseDto,
  VerifyEmailQueryDto,
  VerifyEmailResponseDto,
} from '@common/interfaces/gateway/auth/auth.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { UserResponseDto } from '@common/interfaces/gateway/user/user.dto';
import {
  ChangePasswordTcpRequest,
  ChangePasswordTcpResponse,
  GoogleAuthUrlTcpRequest,
  GoogleAuthUrlTcpResponse,
  GoogleExchangeCodeTcpRequest,
  GoogleExchangeCodeTcpResponse,
  LoginTcpRequest,
  LoginTcpResponse,
  LogoutTcpRequest,
  LogoutTcpResponse,
  RefreshTcpRequest,
  RefreshTcpResponse,
} from '@common/interfaces/tcp/authorizer';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import { MergeCartTcpRequest, MergeCartTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import {
  EnsureFromIdentityTcpRequest,
  EnsureFromIdentityTcpResponse,
  ForgotPasswordTcpRequest,
  ForgotPasswordTcpResponse,
  RegisterTcpRequest,
  RegisterTcpResponse,
  ResendVerificationTcpRequest,
  ResendVerificationTcpResponse,
  ResetPasswordTcpRequest,
  ResetPasswordTcpResponse,
  UserIdTcpRequest,
  UserTcpResponse,
  VerifyEmailTcpRequest,
  VerifyEmailTcpResponse,
} from '@common/interfaces/tcp/user';
import { authConfig } from '../auth.config';
import { ForgotPasswordLimiter } from '../services/forgot-password-limiter.service';
import { LoginFailureLimiter } from '../services/login-failure-limiter.service';
import {
  baseCookieOptions,
  clearAuthCookies,
  googleState,
  isRememberedSession,
  landingPath,
  rememberFromGoogleState,
  setAuthCookies,
} from '../utils/auth-cookie.util';
import { BusinessError, tcpCall } from '../utils/tcp.util';

const { AUTHORIZER, USER, CART } = TCP_REQUEST_MESSAGE;

/** Cookie giữ giá trị `state` của lần chuyển hướng sang Keycloak; chỉ gửi kèm đường dẫn callback. */
const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_STATE_MAX_AGE_MS = 10 * 60 * 1000;

const MESSAGES = {
  REGISTERED: 'Đăng ký thành công. Vui lòng mở email để xác thực tài khoản.',
  // Cùng một câu dù email có tồn tại hay không, để không ai dò được email nào đã đăng ký.
  VERIFICATION_SENT: 'Nếu email đã đăng ký và chưa xác thực, chúng tôi đã gửi lại thư xác thực.',
  // Cùng một câu cho mọi trường hợp: có tài khoản, không có, bị khoá, vượt giới hạn, dịch vụ phía sau lỗi.
  PASSWORD_RESET_SENT: 'Nếu email có tài khoản, chúng tôi đã gửi link đặt lại mật khẩu',
  PASSWORD_RESET_DONE: 'Đã đổi mật khẩu, mời đăng nhập lại',
};

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    @Inject(TCP_SERVICES.AUTHORIZER_SERVICE) private readonly authorizerClient: TcpClient,
    @Inject(TCP_SERVICES.USER_ACCESS_SERVICE) private readonly userClient: TcpClient,
    @Inject(TCP_SERVICES.ORDER_SERVICE) private readonly orderClient: TcpClient,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
    private readonly authCache: AuthCacheService,
    private readonly forgotPasswordLimiter: ForgotPasswordLimiter,
    private readonly loginFailures: LoginFailureLimiter,
  ) {}

  /**
   * Gộp giỏ tạm (cookie cart_token) vào giỏ của khách vừa đăng nhập. Việc này không được làm hỏng đăng nhập:
   * dịch vụ order chưa chạy, chậm hay lỗi thì ghi log và bỏ qua, giỏ tạm vẫn còn để gộp ở lần đăng nhập sau.
   */
  private async mergeGuestCart(
    customerCode: string | null,
    cartToken: string | undefined,
    processId: string,
  ): Promise<boolean> {
    if (!customerCode || !cartToken) return false;
    try {
      const response = await firstValueFrom(
        this.orderClient
          .send<MergeCartTcpResponse, MergeCartTcpRequest>(CART.MERGE, { data: { customerCode, cartToken }, processId })
          .pipe(timeout(this.config.CART_MERGE_TIMEOUT_MS)),
      );
      return response.data?.merged === true;
    } catch (error) {
      const reason = (error as { code?: string; message?: string })?.code ?? (error as Error)?.message ?? 'không rõ';
      this.logger.warn(`Bỏ qua việc gộp giỏ hàng khi đăng nhập (${processId}): ${reason}`);
      return false;
    }
  }

  // ---------- đăng ký và xác thực email ----------

  @Post('register')
  @LoginThrottle()
  @ApiOperation({ summary: 'Đăng ký tài khoản khách hàng; hệ thống gửi thư xác thực email' })
  @ApiCreatedResponse({ type: MessageResponseDto })
  async register(@Body() body: RegisterRequestDto, @ProcessId() processId: string) {
    await tcpCall<RegisterTcpResponse, RegisterTcpRequest>(this.userClient, USER.REGISTER, body, processId);
    return new ResponseDto<MessageResponseDto>({
      data: { message: MESSAGES.REGISTERED },
      message: MESSAGES.REGISTERED,
      statusCode: HttpStatus.CREATED,
    });
  }

  @Get('verify-email')
  @ApiOperation({ summary: 'Xác thực email bằng mã trong liên kết gửi qua thư' })
  @ApiOkResponse({ type: VerifyEmailResponseDto })
  async verifyEmail(@Query() query: VerifyEmailQueryDto, @ProcessId() processId: string) {
    const data = await tcpCall<VerifyEmailTcpResponse, VerifyEmailTcpRequest>(
      this.userClient,
      USER.VERIFY_EMAIL,
      { token: query.token },
      processId,
    );
    return new ResponseDto<VerifyEmailResponseDto>({ data });
  }

  @Post('resend-verification-email')
  @HttpCode(HttpStatus.OK)
  @LoginThrottle()
  @ApiOperation({ summary: 'Gửi lại thư xác thực; luôn trả cùng một thông báo dù email có tồn tại hay không' })
  @ApiOkResponse({ type: MessageResponseDto })
  async resendVerification(@Body() body: ResendVerificationRequestDto, @ProcessId() processId: string) {
    await tcpCall<ResendVerificationTcpResponse, ResendVerificationTcpRequest>(
      this.userClient,
      USER.RESEND_VERIFICATION,
      { email: body.email },
      processId,
    );
    return new ResponseDto<MessageResponseDto>({
      data: { message: MESSAGES.VERIFICATION_SENT },
      message: MESSAGES.VERIFICATION_SENT,
    });
  }

  // ---------- quên mật khẩu ----------

  /**
   * Không gắn `@LoginThrottle()` (vượt giới hạn sẽ ra 429): giới hạn theo IP nằm trong ForgotPasswordLimiter, theo email
   * nằm ở user-access, và cả hai chỉ ghi log. Không chờ user-access trả lời: thời gian phản hồi như nhau dù email có tài
   * khoản hay không (có tài khoản thì phải ghi database, phát Kafka), và lỗi phía sau cũng không làm đổi câu trả lời.
   */
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Quên mật khẩu: gửi link đặt lại; luôn trả cùng một thông báo dù email có tồn tại hay không',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  async forgotPassword(
    @Body() body: ForgotPasswordRequestDto,
    @Req() request: Request,
    @ProcessId() processId: string,
  ) {
    if (await this.forgotPasswordLimiter.allow(clientIp(request))) {
      void tcpCall<ForgotPasswordTcpResponse, ForgotPasswordTcpRequest>(
        this.userClient,
        USER.FORGOT_PASSWORD,
        { email: body.email },
        processId,
      ).catch((error: unknown) =>
        this.logger.error(
          `Không xử lý được yêu cầu quên mật khẩu (${processId}): ${(error as { code?: string })?.code ?? (error as Error)?.message}`,
        ),
      );
    }
    return new ResponseDto<MessageResponseDto>({
      data: { message: MESSAGES.PASSWORD_RESET_SENT },
      message: MESSAGES.PASSWORD_RESET_SENT,
    });
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @LoginThrottle()
  @ApiOperation({
    summary:
      'Đặt mật khẩu mới bằng mã trong thư; mọi phiên bị đăng xuất. Mã sai, hết hạn hoặc đã dùng: 400 RESET_TOKEN_INVALID',
  })
  @ApiOkResponse({ type: ResetPasswordResponseDto })
  async resetPassword(
    @Body() body: ResetPasswordRequestDto,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const data = await tcpCall<ResetPasswordTcpResponse, ResetPasswordTcpRequest>(
      this.userClient,
      USER.RESET_PASSWORD,
      { token: body.token, newPassword: body.newPassword },
      processId,
      this.config.RESET_PASSWORD_TIMEOUT_MS,
    );
    // Mọi phiên đã bị thu hồi: cookie của trình duyệt này (nếu có) cũng không còn dùng được.
    clearAuthCookies(response, this.config.COOKIE_SECURE);
    return new ResponseDto<ResetPasswordResponseDto>({ data, message: MESSAGES.PASSWORD_RESET_DONE });
  }

  // ---------- đăng nhập, làm mới phiên, đăng xuất ----------

  /**
   * Hai lớp giới hạn: theo IP (`@LoginThrottle()`) và theo tài khoản (LoginFailureLimiter: đủ N lần sai thì 429
   * LOGIN_TEMPORARILY_LOCKED + Retry-After, không gọi Keycloak). Câu trả lời như nhau dù email có tài khoản hay không.
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @LoginThrottle()
  @ApiOperation({ summary: 'Đăng nhập bằng email và mật khẩu; đặt cookie access_token, refresh_token' })
  @ApiOkResponse({ type: LoginResponseDto })
  async login(
    @Body() body: LoginRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const gate = await this.loginFailures.check(body.email);
    if ('retryAfterSeconds' in gate) {
      response.setHeader('Retry-After', String(gate.retryAfterSeconds));
      throw new BusinessError(ERROR_CODE.LOGIN_TEMPORARILY_LOCKED, HttpStatus.TOO_MANY_REQUESTS);
    }

    let session: LoginTcpResponse;
    try {
      session = await tcpCall<LoginTcpResponse, LoginTcpRequest>(
        this.authorizerClient,
        AUTHORIZER.LOGIN,
        { email: body.email, password: body.password },
        processId,
      );
    } catch (error) {
      // Chỉ sai mật khẩu / không có tài khoản mới tính; tài khoản bị khoá, chưa xác thực, lỗi dịch vụ thì không.
      if ((error as { code?: string } | null)?.code === ERROR_CODE.INVALID_CREDENTIALS) {
        await this.loginFailures.recordFailure(body.email);
      }
      throw error;
    }
    await this.loginFailures.reset(body.email);
    const { user } = await tcpCall<UserTcpResponse, UserIdTcpRequest>(
      this.userClient,
      USER.RECORD_LOGIN,
      { userId: session.user.id },
      processId,
    );
    const mergedFromGuest = await this.mergeGuestCart(
      user.customerCode,
      request.cookies?.[CookieNames.CART_TOKEN],
      processId,
    );

    setAuthCookies(response, session, this.config.COOKIE_SECURE, body.rememberMe ?? true);
    return new ResponseDto<LoginResponseDto>({ data: { user, mergedFromGuest } });
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đổi refresh token (cookie) lấy cặp token mới và đặt lại cookie' })
  @ApiOkResponse({ type: UserResponseDto })
  async refresh(
    @Body() body: RefreshRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const refreshToken: string | undefined = request.cookies?.[CookieNames.REFRESH_TOKEN] || body?.refreshToken;
    if (!refreshToken) throw new BusinessError(ERROR_CODE.AUTH_REQUIRED, HttpStatus.UNAUTHORIZED);

    let session: RefreshTcpResponse;
    try {
      session = await tcpCall<RefreshTcpResponse, RefreshTcpRequest>(
        this.authorizerClient,
        AUTHORIZER.REFRESH,
        { refreshToken },
        processId,
      );
    } catch (error) {
      // Phiên không còn dùng được (hết hạn, đã đăng xuất, tài khoản bị khoá): xoá cookie để trình duyệt thôi gửi token chết,
      // từ đó các route nhận khách vãng lai coi người này là khách. Lỗi hạ tầng (5xx) thì giữ cookie để thử lại sau.
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === HttpStatus.UNAUTHORIZED || status === HttpStatus.FORBIDDEN)
        clearAuthCookies(response, this.config.COOKIE_SECURE);
      throw error;
    }

    const { user } = await tcpCall<UserTcpResponse, UserIdTcpRequest>(
      this.userClient,
      USER.GET_PROFILE,
      { userId: session.user.id },
      processId,
    );
    // Giữ đúng lựa chọn "Ghi nhớ đăng nhập" lúc đăng nhập: phiên không ghi nhớ vẫn là cookie phiên sau khi làm mới.
    setAuthCookies(response, session, this.config.COOKIE_SECURE, isRememberedSession(request.cookies));
    return new ResponseDto<UserResponseDto>({ data: { user } });
  }

  // Không bắt buộc access token còn hạn: người dùng phải đăng xuất được cả khi token vừa hết hạn.
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Đăng xuất: thu hồi phiên ở Keycloak, xoá cookie xác thực và cookie giỏ tạm' })
  @ApiOkResponse({ type: LogoutResponseDto })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const accessToken = extractAccessToken(request);
    const refreshToken: string | undefined = request.cookies?.[CookieNames.REFRESH_TOKEN];

    if (accessToken || refreshToken) {
      try {
        await tcpCall<LogoutTcpResponse, LogoutTcpRequest>(
          this.authorizerClient,
          AUTHORIZER.LOGOUT,
          { accessToken, refreshToken },
          processId,
        );
      } catch (error) {
        this.logger.warn(
          `Không thu hồi được phiên ở authorizer (${processId}): ${(error as { code?: string })?.code ?? (error as Error)?.message}`,
        );
      }
      if (accessToken) await this.authCache.forget(accessToken);
    }

    clearAuthCookies(response, this.config.COOKIE_SECURE, true);
    return new ResponseDto<LogoutResponseDto>({ data: { loggedOut: true } });
  }

  @Get('me')
  @Authorization({ secured: true })
  @ApiOperation({ summary: 'Người dùng đang đăng nhập (đọc từ cookie access_token)' })
  @ApiOkResponse({ type: UserResponseDto })
  async me(@UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    const data = await tcpCall<UserTcpResponse, UserIdTcpRequest>(
      this.userClient,
      USER.GET_PROFILE,
      { userId: user.id },
      processId,
    );
    return new ResponseDto<UserResponseDto>({ data });
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @Authorization({ secured: true })
  @LoginThrottle()
  @ApiOperation({ summary: 'Đổi mật khẩu; mọi phiên khác bị đăng xuất, thiết bị này nhận phiên mới' })
  @ApiOkResponse({ type: ChangePasswordResponseDto })
  async changePassword(
    @Body() body: ChangePasswordRequestDto,
    @UserData() user: AuthorizedUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    const result = await tcpCall<ChangePasswordTcpResponse, ChangePasswordTcpRequest>(
      this.authorizerClient,
      AUTHORIZER.CHANGE_PASSWORD,
      {
        keycloakUserId: user.keycloakUserId,
        email: user.email,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      },
      processId,
    );

    if (result.tokens)
      setAuthCookies(response, result.tokens, this.config.COOKIE_SECURE, isRememberedSession(request.cookies));
    else clearAuthCookies(response, this.config.COOKIE_SECURE);
    return new ResponseDto<ChangePasswordResponseDto>({
      data: { passwordChanged: result.passwordChanged, refreshTokenRevoked: result.refreshTokenRevoked },
    });
  }

  // ---------- đăng nhập Google bằng chuyển hướng qua Keycloak ----------

  private get googleCallbackUrl(): string {
    return `${this.config.BFF_PUBLIC_URL}/${this.config.GLOBAL_PREFIX}/auth/google/callback`;
  }

  private get oauthStateCookieOptions() {
    return { ...baseCookieOptions(this.config.COOKIE_SECURE), path: `/${this.config.GLOBAL_PREFIX}/auth/google` };
  }

  @Get('google')
  @Redirect()
  @ApiOperation({
    summary:
      'Chuyển hướng sang Keycloak để đăng nhập Google; 503 GOOGLE_LOGIN_UNAVAILABLE nếu chưa cấu hình khoá Google',
  })
  @ApiFoundResponse({ description: 'Chuyển hướng tới trang đăng nhập Google của Keycloak' })
  async google(
    @Query('remember') remember: string | undefined,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    // `state` chống giả mạo yêu cầu: callback chỉ được chấp nhận khi mang đúng giá trị trình duyệt này đã nhận.
    // Hậu tố mang lựa chọn "Ghi nhớ đăng nhập" của trang đăng nhập (`?remember=0` là không ghi nhớ; mặc định ghi nhớ).
    const state = googleState(randomBytes(24).toString('base64url'), remember !== '0');
    const { url } = await tcpCall<GoogleAuthUrlTcpResponse, GoogleAuthUrlTcpRequest>(
      this.authorizerClient,
      AUTHORIZER.GOOGLE_AUTH_URL,
      { redirectUri: this.googleCallbackUrl, state },
      processId,
    );
    response.cookie(OAUTH_STATE_COOKIE, state, { ...this.oauthStateCookieOptions, maxAge: OAUTH_STATE_MAX_AGE_MS });
    return { url, statusCode: HttpStatus.FOUND };
  }

  @Get('google/callback')
  @Redirect()
  @ApiOperation({
    summary: 'Keycloak chuyển hướng về đây: đổi mã lấy token, tạo hồ sơ nếu là lần đầu, đặt cookie rồi về frontend',
  })
  @ApiFoundResponse({ description: 'Chuyển hướng về frontend; lỗi thì về /login?error=<mã>' })
  async googleCallback(
    @Query() query: GoogleCallbackQueryDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @ProcessId() processId: string,
  ) {
    // Đây là điều hướng của trình duyệt, không phải lời gọi API: mọi kết quả đều là một lần chuyển hướng về frontend.
    const fail = (code: string) => ({
      url: `${this.config.FRONTEND_URL}/login?error=${encodeURIComponent(code)}`,
      statusCode: HttpStatus.FOUND,
    });

    const expectedState: string | undefined = request.cookies?.[OAUTH_STATE_COOKIE];
    response.clearCookie(OAUTH_STATE_COOKIE, this.oauthStateCookieOptions);

    const sameState =
      !!expectedState &&
      !!query.state &&
      expectedState.length === query.state.length &&
      timingSafeEqual(new Uint8Array(Buffer.from(expectedState)), new Uint8Array(Buffer.from(query.state)));
    if (query.error || !query.code || !sameState) return fail(ERROR_CODE.GOOGLE_LOGIN_FAILED);

    try {
      const session = await tcpCall<GoogleExchangeCodeTcpResponse, GoogleExchangeCodeTcpRequest>(
        this.authorizerClient,
        AUTHORIZER.GOOGLE_EXCHANGE_CODE,
        { code: query.code, redirectUri: this.googleCallbackUrl },
        processId,
      );
      const ensured = await tcpCall<EnsureFromIdentityTcpResponse, EnsureFromIdentityTcpRequest>(
        this.userClient,
        USER.ENSURE_FROM_IDENTITY,
        session.identity,
        processId,
      );

      if (ensured.user.isBlocked) {
        await tcpCall<LogoutTcpResponse, LogoutTcpRequest>(
          this.authorizerClient,
          AUTHORIZER.LOGOUT,
          { accessToken: session.accessToken, refreshToken: session.refreshToken },
          processId,
        );
        return fail(ERROR_CODE.USER_BLOCKED);
      }

      const { user } = await tcpCall<UserTcpResponse, UserIdTcpRequest>(
        this.userClient,
        USER.RECORD_LOGIN,
        { userId: ensured.user._id },
        processId,
      );
      await this.mergeGuestCart(user.customerCode, request.cookies?.[CookieNames.CART_TOKEN], processId);
      setAuthCookies(response, session, this.config.COOKIE_SECURE, rememberFromGoogleState(expectedState as string));
      return { url: this.config.FRONTEND_URL + landingPath(user.role), statusCode: HttpStatus.FOUND };
    } catch (error) {
      const code = (error as { code?: string })?.code;
      this.logger.warn(`Đăng nhập Google thất bại (${processId}): ${code ?? (error as Error)?.message}`);
      return fail(code === ERROR_CODE.GOOGLE_LOGIN_UNAVAILABLE ? code : ERROR_CODE.GOOGLE_LOGIN_FAILED);
    }
  }
}
