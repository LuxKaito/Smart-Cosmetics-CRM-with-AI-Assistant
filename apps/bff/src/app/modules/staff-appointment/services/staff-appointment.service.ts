import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  StaffAppointmentDetailResponseDto,
  StaffAppointmentDto,
  StaffAppointmentListResponseDto,
  StaffAppointmentOutcome,
} from '@common/interfaces/gateway/staff-appointment/staff-appointment.dto';
import { bffAiConfig } from '../../ai/ai.config';
import { ChatbotIdentity, ChatbotTokenProvider } from '../../ai/providers/chatbot-token.provider';
import { BffBusinessError } from '../../order/client/business-error';
import {
  assertAppointmentId,
  chatbotErrorToException,
  resolveAppointmentDate,
  toStaffAppointment,
} from '../utils/staff-appointment.util';

/** Chatbot chỉ đọc, ghi một bảng nhỏ; quá chừng này mili giây thì coi như không sẵn sàng thay vì để nhân viên chờ. */
export const STAFF_APPOINTMENT_TIMEOUT_MS = 10_000;

const unavailable = () => new BffBusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);

/**
 * Lịch hẹn tư vấn của cửa hàng cho nhân viên (mục 1.3 của kế hoạch hợp nhất chatbot). Dữ liệu nằm ở chatbot; BFF gọi
 * `GET/PATCH {CHATBOT_URL}/api/v1/staff/appointments` bằng token nhân viên do authorizer ký (`role: "staff"`).
 */
@Injectable()
export class StaffAppointmentService {
  private readonly logger = new Logger(StaffAppointmentService.name);
  private readonly baseUrl: string;

  constructor(
    @Inject(bffAiConfig.KEY) config: ConfigType<typeof bffAiConfig>,
    private readonly tokens: ChatbotTokenProvider,
  ) {
    this.baseUrl = `${config.chatbotUrl}${config.chatbotApiPrefix.replace(/\/+$/, '')}`;
  }

  async list(
    date: string | undefined,
    user: AuthorizedUser,
    processId?: string,
  ): Promise<StaffAppointmentListResponseDto> {
    const day = resolveAppointmentDate(date);
    const body = await this.call(
      user,
      'GET',
      `/staff/appointments?${new URLSearchParams({ date: day })}`,
      undefined,
      processId,
    );
    if (!Array.isArray(body)) throw this.malformed('GET', body);
    return {
      date: day,
      items: body.map(toStaffAppointment).filter((item): item is StaffAppointmentDto => item !== null),
    };
  }

  async updateStatus(
    id: string,
    status: StaffAppointmentOutcome,
    user: AuthorizedUser,
    processId?: string,
  ): Promise<StaffAppointmentDetailResponseDto> {
    const appointmentId = assertAppointmentId(id);
    const body = await this.call(
      user,
      'PATCH',
      `/staff/appointments/${encodeURIComponent(appointmentId)}`,
      { status },
      processId,
    );
    const appointment = toStaffAppointment(body);
    if (!appointment) throw this.malformed('PATCH', body);
    this.logger.log(`Nhân viên ${user.id} đánh dấu lịch hẹn ${appointmentId}: ${appointment.status}`);
    return { appointment };
  }

  /**
   * Gọi chatbot và trả thân JSON của phản hồi thành công. Chatbot trả 401 (token hết hạn, khoá đổi) thì bỏ token đang
   * lưu và thử lại đúng một lần với token mới; vẫn bị từ chối thì là lỗi cấu hình phía máy chủ, trả 503.
   */
  private async call(
    user: AuthorizedUser,
    method: 'GET' | 'PATCH',
    path: string,
    json: unknown,
    processId?: string,
    retried = false,
  ): Promise<unknown> {
    const identity: ChatbotIdentity = { staffUserId: user.id };
    const startedAt = Date.now();

    let token: string;
    try {
      token = await this.tokens.getToken(identity, processId);
    } catch (error) {
      this.logger.error(
        `Không lấy được token chatbot cho nhân viên ${user.id}: ${(error as Error)?.message ?? String(error)}`,
      );
      throw unavailable();
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(json === undefined ? {} : { 'content-type': 'application/json' }),
          ...(processId ? { 'x-request-id': processId } : {}),
        },
        body: json === undefined ? undefined : JSON.stringify(json),
        signal: AbortSignal.timeout(STAFF_APPOINTMENT_TIMEOUT_MS),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } })?.cause?.code ?? (error as Error)?.name ?? String(error);
      this.logger.error(`Gọi chatbot ${method} ${path.split('?')[0]} lỗi: ${cause}`);
      throw unavailable();
    }

    const body = await this.readJson(response);
    this.logger.log(
      `STAFF APPOINTMENT >> ${method} ${path.split('?')[0]} >> ${response.status} >> ${Date.now() - startedAt} ms`,
    );
    if (response.ok) return body;

    if (response.status === HttpStatus.UNAUTHORIZED || response.status === HttpStatus.FORBIDDEN) {
      this.tokens.invalidate(identity);
      if (response.status === HttpStatus.UNAUTHORIZED && !retried)
        return this.call(user, method, path, json, processId, true);
      this.logger.error(
        `Chatbot từ chối token nhân viên (${response.status}); kiểm tra CHATBOT_JWT_SECRET, ISSUER, AUDIENCE hai bên.`,
      );
      throw unavailable();
    }
    if (response.status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(`Chatbot lỗi ${response.status} ở ${method} ${path.split('?')[0]}`);
    }
    throw chatbotErrorToException(response.status, body);
  }

  /** Thân JSON của phản hồi; không phải JSON thì undefined. */
  private async readJson(response: Response): Promise<unknown> {
    const raw = await response.text().catch(() => '');
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
  }

  private malformed(method: string, body: unknown): BffBusinessError {
    this.logger.error(`Chatbot trả dữ liệu lịch hẹn không đúng dạng ở ${method}: ${typeof body}`);
    return unavailable();
  }
}
