import { HttpStatus, Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import type { Response } from 'express';
import { Agent as HttpAgent, ClientRequest, IncomingMessage, request as httpRequest } from 'http';
import { Agent as HttpsAgent, request as httpsRequest } from 'https';
import { pipeline } from 'stream';
import { MetadataKeys } from '@common/constants/common.constant';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { bffAiConfig } from '../ai.config';
import { AI_ORIGINAL_CONTENT_TYPE, AiRequest } from '../middlewares/ai-body-passthrough.middleware';
import { ChatbotIdentity, ChatbotTokenProvider, identityKey } from '../providers/chatbot-token.provider';
import { AiIdentityService } from './ai-identity.service';
import {
  bodyLimitOf,
  buildUpstreamHeaders,
  buildUpstreamPath,
  isEventStream,
  isTokenRejection,
  pickResponseHeaders,
} from '../utils/ai-proxy.util';
import { createSseFieldFilter } from '../utils/sse-field-filter';

/** Số liệu nội bộ trong sự kiện `final` của chatbot (token, chi phí, mã theo dõi LangSmith): chỉ quản trị, nhân viên thấy. */
const INTERNAL_FINAL_FIELDS = ['usage', 'cost_usd', 'run_id'] as const;
const canSeeInternalMetrics = (user: AuthorizedUser | null) => user?.role === 'admin' || user?.role === 'staff';

export interface AiForwardOptions {
  /** Các đoạn đường dẫn phía chatbot, sau tiền tố /api/v1. */
  segments: string[];
  /** Thân thay cho thân của khách (JSON). Dùng khi BFF tự dựng yêu cầu, ví dụ nhận kết quả phân tích da về tài khoản. */
  jsonBody?: unknown;
  /** Danh tính dùng thay cho danh tính suy ra từ request. */
  identity?: ChatbotIdentity;
}

/**
 * Lỗi do chính BFF phát hiện. Dùng đúng khuôn `{ code, message }` của chatbot (docs/api.md, "Conventions"),
 * vì nhóm /ai không bọc khuôn `{ success, message, data }` và frontend rẽ nhánh theo `code`.
 */
const AI_ERRORS = {
  NOT_FOUND: { status: HttpStatus.NOT_FOUND, message: 'Không tìm thấy đường dẫn.' },
  PAYLOAD_TOO_LARGE: {
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    message: 'Dữ liệu gửi lên quá lớn. Bạn hãy giảm số ảnh hoặc dùng ảnh nhỏ hơn.',
  },
  LOGIN_REQUIRED: { status: HttpStatus.UNAUTHORIZED, message: 'Bạn cần đăng nhập để thực hiện thao tác này.' },
  AI_AUTH_UNAVAILABLE: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Chưa xác thực được với máy chủ tư vấn. Bạn thử lại sau ít phút nhé.',
  },
  BACKEND_UNREACHABLE: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'Không kết nối được tới máy chủ tư vấn. Bạn thử lại sau ít phút nhé.',
  },
  BACKEND_TIMEOUT: {
    status: HttpStatus.GATEWAY_TIMEOUT,
    message: 'Máy chủ tư vấn phản hồi quá lâu. Bạn thử lại sau ít phút nhé.',
  },
} as const;

export type AiErrorCode = keyof typeof AI_ERRORS;

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD']);

@Injectable()
export class AiProxyService implements OnModuleDestroy {
  private readonly logger = new Logger(AiProxyService.name);
  private readonly target: URL;
  private readonly agent: HttpAgent | HttpsAgent;

  constructor(
    @Inject(bffAiConfig.KEY) private readonly config: ConfigType<typeof bffAiConfig>,
    private readonly tokens: ChatbotTokenProvider,
    private readonly identities: AiIdentityService,
  ) {
    this.target = new URL(config.chatbotUrl);
    // Giữ kết nối tới chatbot giữa các yêu cầu, đỡ bắt tay TCP lại mỗi lần.
    this.agent =
      this.target.protocol === 'https:' ? new HttpsAgent({ keepAlive: true }) : new HttpAgent({ keepAlive: true });
  }

  onModuleDestroy(): void {
    this.agent.destroy();
  }

  /** Trả lỗi theo khuôn của chatbot. Không làm gì nếu phản hồi đã bắt đầu được gửi. */
  sendError(response: Response, code: AiErrorCode, extraHeaders: Record<string, string> = {}): void {
    if (response.headersSent) return;
    const { status, message } = AI_ERRORS[code];
    response.status(status).set(extraHeaders).json({ code, message });
  }

  /**
   * Chuyển tiếp một yêu cầu sang chatbot và chuyển nguyên phản hồi (mã trạng thái, thân) về cho khách.
   * - Thân request đi dạng luồng, không nạp vào bộ nhớ (ảnh phân tích da tới khoảng 24 MB).
   * - Phản hồi đi dạng luồng: mỗi mảnh nhận từ chatbot được ghi ra ngay, nên SSE tới trình duyệt theo đúng nhịp.
   * - Khách ngắt kết nối thì huỷ luôn yêu cầu phía chatbot.
   *
   * Hàm chỉ trả về khi phản hồi đã kết thúc, và trả một đối tượng rỗng: ExceptionInterceptor toàn cục gắn
   * `processID` vào giá trị trả về của mọi handler, nên giá trị đó phải là đối tượng dù Nest không gửi nó đi
   * (controller dùng `@Res()`).
   */
  async forward(
    request: AiRequest,
    response: Response,
    user: AuthorizedUser | null,
    options: AiForwardOptions,
  ): Promise<object> {
    const startedAt = Date.now();
    const query = request.originalUrl.includes('?')
      ? request.originalUrl.slice(request.originalUrl.indexOf('?') + 1)
      : '';
    const path = buildUpstreamPath(this.config.chatbotApiPrefix, options.segments, query);
    if (!path) {
      this.sendError(response, 'NOT_FOUND');
      return {};
    }

    const method = request.method.toUpperCase();
    const body = this.bodyOf(request, method, options);
    const limit = bodyLimitOf(options.segments, this.config);
    if (body.length !== undefined && body.length > limit) {
      // Đóng kết nối thay vì đọc bỏ hàng chục MB còn lại của thân.
      this.sendError(response, 'PAYLOAD_TOO_LARGE', { connection: 'close' });
      return {};
    }

    const identity = options.identity ?? this.identities.resolve(request, response, user);
    const processId = (request as unknown as Record<string, string | undefined>)[MetadataKeys.PROCESS_ID];
    let token: string;
    try {
      token = await this.tokens.getToken(identity, processId);
    } catch (error) {
      this.logger.error(`Không lấy được token chatbot: ${(error as Error)?.message ?? String(error)}`);
      this.sendError(response, 'AI_AUTH_UNAVAILABLE');
      return {};
    }

    const status = await this.pipeThrough({
      request,
      response,
      method,
      path,
      body,
      limit,
      token,
      identity,
      processId,
      revealMetrics: canSeeInternalMetrics(user),
    });
    this.logger.log(
      `AI >> ${method} ${options.segments.join('/')} >> ${identityKey(identity).replace(/^guest:.*/, 'guest')} >> ${status} >> ${Date.now() - startedAt} ms`,
    );
    return {};
  }

  /** Thân sẽ gửi sang chatbot: thân BFF tự dựng, thân đã bị parser đọc sẵn, hoặc chính luồng của request. */
  private bodyOf(
    request: AiRequest,
    method: string,
    options: AiForwardOptions,
  ): { buffer?: Buffer; stream: boolean; contentType?: string; length?: number } {
    if (options.jsonBody !== undefined) {
      const buffer = Buffer.from(JSON.stringify(options.jsonBody), 'utf8');
      return { buffer, stream: false, contentType: 'application/json', length: buffer.length };
    }
    if (METHODS_WITHOUT_BODY.has(method)) return { stream: false };

    const contentType = request[AI_ORIGINAL_CONTENT_TYPE] ?? request.headers['content-type'];
    // Dự phòng khi middleware aiBodyPassthrough chưa được gắn trong main.ts: parser JSON đã đọc hết luồng,
    // nhưng nhờ `rawBody: true` vẫn còn nguyên các byte gốc.
    if (Buffer.isBuffer(request.rawBody)) {
      return { buffer: request.rawBody, stream: false, contentType, length: request.rawBody.length };
    }
    const declared = Number(request.headers['content-length']);
    const hasBody = declared > 0 || request.headers['transfer-encoding'] !== undefined;
    if (!hasBody) return { stream: false };
    return { stream: true, contentType, length: Number.isFinite(declared) && declared > 0 ? declared : undefined };
  }

  private pipeThrough(input: {
    request: AiRequest;
    response: Response;
    method: string;
    path: string;
    body: { buffer?: Buffer; stream: boolean; contentType?: string; length?: number };
    limit: number;
    token: string;
    identity: ChatbotIdentity;
    processId?: string;
    /** false: xoá số liệu nội bộ khỏi sự kiện `final` của luồng SSE trước khi gửi cho trình duyệt. */
    revealMetrics: boolean;
  }): Promise<number | string> {
    const { request, response, method, path, body, limit, token, identity } = input;

    return new Promise<number | string>((resolve) => {
      let settled = false;
      let failure: AiErrorCode | 'CLIENT_CLOSED' | undefined;
      const finish = (outcome: number | string) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };

      const send = this.target.protocol === 'https:' ? httpsRequest : httpRequest;
      const upstream: ClientRequest = send({
        protocol: this.target.protocol,
        hostname: this.target.hostname,
        port: this.target.port || undefined,
        agent: this.agent,
        method,
        path,
        headers: buildUpstreamHeaders({
          incoming: request.headers,
          token,
          contentType: body.buffer || body.stream ? body.contentType : undefined,
          contentLength: body.buffer || body.stream ? body.length : undefined,
          requestId: input.processId,
        }),
      });

      const abort = (reason: AiErrorCode | 'CLIENT_CLOSED') => {
        failure ??= reason;
        request.unpipe(upstream);
        // Truyền lỗi tường minh để sự kiện 'error' bên dưới luôn chạy và là nơi duy nhất trả lời khách.
        upstream.destroy(new Error(failure));
      };

      upstream.setTimeout(this.config.upstreamIdleTimeoutMs, () => abort('BACKEND_TIMEOUT'));

      // Khách đóng trình duyệt hoặc bấm dừng: huỷ yêu cầu phía chatbot, không giữ kết nối chờ câu trả lời không ai đọc.
      response.on('close', () => {
        if (!response.writableFinished) abort('CLIENT_CLOSED');
        finish(failure ?? response.statusCode);
      });

      upstream.on('error', (error: NodeJS.ErrnoException) => {
        if (failure === 'CLIENT_CLOSED') return finish('CLIENT_CLOSED');
        if (!failure)
          this.logger.error(`Gọi chatbot ${method} ${path.split('?')[0]} lỗi: ${error.code ?? error.message}`);
        if (response.headersSent) {
          // Phản hồi đang gửi dở mà chatbot đứt: cắt kết nối để trình duyệt biết là lỗi, không coi như đã nhận đủ.
          response.destroy();
        } else {
          this.sendError(
            response,
            failure ?? 'BACKEND_UNREACHABLE',
            failure === 'PAYLOAD_TOO_LARGE' ? { connection: 'close' } : {},
          );
        }
        finish(failure ?? 'BACKEND_UNREACHABLE');
      });

      upstream.on('response', (upstreamResponse: IncomingMessage) => {
        const status = upstreamResponse.statusCode ?? HttpStatus.BAD_GATEWAY;

        response.statusCode = status;
        // setHeader của Node, không phải res.set của Express: Express tự thêm charset vào Content-Type.
        for (const [name, value] of Object.entries(pickResponseHeaders(upstreamResponse.headers))) {
          response.setHeader(name, value);
        }
        const eventStream = isEventStream(upstreamResponse.headers['content-type']);
        const filtered = eventStream && !input.revealMetrics;
        // Thân đã lọc đổi độ dài: bỏ Content-Length (SSE vốn gửi dạng chunked).
        if (filtered) response.removeHeader('content-length');
        if (eventStream) {
          // Gửi header ngay và tắt thuật toán Nagle để từng sự kiện SSE không bị gom chờ gói sau.
          response.flushHeaders();
          response.socket?.setNoDelay(true);
        }
        if (filtered && status !== HttpStatus.UNAUTHORIZED) {
          // pipeline để lỗi ở bất kỳ đoạn nào cũng huỷ cả chuỗi (pipe() không chuyển lỗi qua Transform).
          pipeline(upstreamResponse, createSseFieldFilter('final', INTERNAL_FINAL_FIELDS), response, (error) => {
            if (error && !response.destroyed) response.destroy();
          });
          return;
        }
        upstreamResponse.on('error', () => response.destroy());
        if (status !== HttpStatus.UNAUTHORIZED) {
          upstreamResponse.pipe(response);
          return;
        }
        // 401: thân nhỏ ({ code, message }), đọc hết để biết chatbot từ chối token hay chỉ đòi đăng nhập,
        // rồi gửi nguyên các byte đó cho khách.
        const chunks: Uint8Array[] = [];
        upstreamResponse.on('data', (chunk: Uint8Array) => chunks.push(chunk));
        upstreamResponse.on('end', () => {
          const body = Buffer.concat(chunks);
          // Token hết hạn hoặc sai chữ ký: bỏ token đang lưu để lần gọi sau xin token mới.
          if (isTokenRejection(status, body.toString('utf8'))) this.tokens.invalidate(identity);
          response.end(body);
        });
      });

      if (body.buffer) {
        upstream.end(body.buffer);
      } else if (body.stream) {
        let received = 0;
        request.on('data', (chunk: Buffer) => {
          received += chunk.length;
          // Thân không khai Content-Length (chunked) hoặc khai sai: vẫn chặn theo số byte thật.
          if (received > limit) abort('PAYLOAD_TOO_LARGE');
        });
        request.on('error', () => abort('CLIENT_CLOSED'));
        request.pipe(upstream);
      } else {
        upstream.end();
      }
    });
  }
}
