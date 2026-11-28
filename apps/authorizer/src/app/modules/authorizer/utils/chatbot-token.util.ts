import { sign } from 'jsonwebtoken';
import {
  ChatbotServiceName,
  CreateChatbotTokenTcpRequest,
  CreateChatbotTokenTcpResponse,
} from '@common/interfaces/tcp/contracts/authorizer.contract';

/** Mã khách hàng và mã phiên chỉ gồm chữ, số, gạch; chặn việc truyền "guest:..." vào chỗ mã khách hàng. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Giá trị `sub` của token chatbot (smart-cosmetics-chatbot/docs/api.md, "Token contract"): mã khách hàng với người đã đăng nhập,
 * `guest:<mã phiên>` với khách vãng lai. Chatbot coi mọi `sub` không bắt đầu bằng `guest` là mã khách hàng.
 */
export const chatbotSubject = (request: CreateChatbotTokenTcpRequest): string | null => {
  if (request.customerCode) return SAFE_ID.test(request.customerCode) ? request.customerCode : null;
  if (request.guestId && SAFE_ID.test(request.guestId)) return `guest:${request.guestId}`;
  return null;
};

/** Các dịch vụ được xin token dịch vụ. Danh sách đóng: tên lạ không bao giờ thành `sub` của token. */
const CHATBOT_SERVICES: readonly ChatbotServiceName[] = ['ai-bridge'];

/** Hạn tối đa của token dịch vụ, giây: token này mở được các đường nội bộ của chatbot nên phải ngắn. */
export const SERVICE_TOKEN_MAX_TTL_SECONDS = 300;

/** Các claim riêng của token dịch vụ; null khi yêu cầu không phải token dịch vụ hợp lệ. */
export const chatbotServiceClaims = (
  request: CreateChatbotTokenTcpRequest,
): { sub: string; role: 'service' } | null => {
  const name = request.serviceName;
  if (!name || !CHATBOT_SERVICES.includes(name)) return null;
  // Token dịch vụ không thay mặt ai: đi kèm mã khách, mã phiên hay mã nhân viên là yêu cầu lẫn lộn, từ chối luôn.
  if (request.customerCode || request.guestId || request.staffUserId !== undefined) return null;
  return { sub: `service:${name}`, role: 'service' };
};

/**
 * Các claim riêng của token nhân viên; null khi yêu cầu không phải token nhân viên hợp lệ.
 * Chatbot chỉ mở các đường `/staff/*` cho token có `role: "staff"`, nên token này không được lẫn với danh tính
 * của khách hay của dịch vụ: đi kèm bất kỳ loại nào khác là từ chối.
 */
export const chatbotStaffClaims = (request: CreateChatbotTokenTcpRequest): { sub: string; role: 'staff' } | null => {
  const id = request.staffUserId;
  if (typeof id !== 'string' || !SAFE_ID.test(id)) return null;
  if (request.customerCode || request.guestId || request.serviceName !== undefined) return null;
  return { sub: `staff:${id}`, role: 'staff' };
};

export interface ChatbotTokenOptions {
  secret: string;
  /** Rỗng thì không gắn claim `iss`. */
  issuer: string;
  /** Rỗng thì không gắn claim `aud`. */
  audience: string;
  ttlSeconds: number;
}

/**
 * Ký token HS256 bằng khoá dùng chung với chatbot.
 * @param role claim `role` (token dịch vụ và token nhân viên có); token khách giữ nguyên dạng cũ, không mang claim này
 */
export const signChatbotToken = (
  subject: string,
  options: ChatbotTokenOptions,
  nowSeconds = Math.floor(Date.now() / 1000),
  role?: string,
): CreateChatbotTokenTcpResponse => {
  const payload: Record<string, unknown> = { sub: subject, iat: nowSeconds, exp: nowSeconds + options.ttlSeconds };
  if (role) payload['role'] = role;
  if (options.issuer) payload['iss'] = options.issuer;
  if (options.audience) payload['aud'] = options.audience;
  return { token: sign(payload, options.secret, { algorithm: 'HS256' }), expiresIn: options.ttlSeconds };
};
