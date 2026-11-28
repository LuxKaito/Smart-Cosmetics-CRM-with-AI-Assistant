import { JwtPayload, verify, VerifyOptions } from 'jsonwebtoken';

/** Khoá và claim của token chatbot; cùng giá trị authorizer dùng khi ký (`CHATBOT_JWT_*`). */
export interface ChatbotTokenRules {
  secret: string;
  /** Rỗng thì không kiểm `iss`. */
  issuer: string;
  /** Rỗng thì không kiểm `aud`. */
  audience: string;
}

/**
 * `sub` của token KHÁCH ĐÃ ĐĂNG NHẬP: mã khách hàng (KH0001). Không có dấu `:` nên `guest:<phiên>`, `staff:<id>`,
 * `service:<tên>` không bao giờ khớp. Cùng luật SAFE_ID của authorizer (chatbot-token.util.ts).
 */
const CUSTOMER_SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;

/** Lệch đồng hồ cho phép giữa máy ký (authorizer) và BFF, giây. */
const CLOCK_TOLERANCE_SECONDS = 5;

/** Kết quả xác minh: mã khách, hoặc lý do từ chối (để ghi log; trình duyệt / chatbot chỉ nhận 401 chung). */
export type ChatbotCustomerTokenResult =
  { ok: true; customerCode: string } | { ok: false; reason: 'missing' | 'not_configured' | 'invalid' | 'not_customer' };

/** Lấy token từ header `Authorization: Bearer <token>`; không có thì null. */
export const bearerTokenOf = (header: string | string[] | undefined): string | null => {
  const value = Array.isArray(header) ? header[0] : header;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(value ?? '');
  return match ? match[1] : null;
};

/**
 * Xác minh token khách mà chatbot chuyển tiếp: đúng chữ ký HS256 bằng khoá dùng chung, còn hạn (`exp` bắt buộc),
 * đúng `iss` / `aud` khi đã cấu hình, và là token KHÁCH:
 * - không mang claim `role` (token nhân viên có `role: "staff"`, token dịch vụ có `role: "service"`);
 * - `sub` là mã khách, không phải `guest:<phiên>` của khách vãng lai.
 * Chỉ nhận HS256: chặn `alg: none` và việc tráo thuật toán.
 */
export const verifyChatbotCustomerToken = (
  token: string | null | undefined,
  rules: ChatbotTokenRules,
  nowSeconds?: number,
): ChatbotCustomerTokenResult => {
  if (!token) return { ok: false, reason: 'missing' };
  if (!rules.secret) return { ok: false, reason: 'not_configured' };

  const options: VerifyOptions = { algorithms: ['HS256'], clockTolerance: CLOCK_TOLERANCE_SECONDS };
  if (rules.issuer) options.issuer = rules.issuer;
  if (rules.audience) options.audience = rules.audience;
  if (nowSeconds !== undefined) options.clockTimestamp = nowSeconds;

  let payload: JwtPayload | string;
  try {
    payload = verify(token, rules.secret, options);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (!payload || typeof payload !== 'object' || typeof payload.exp !== 'number')
    return { ok: false, reason: 'invalid' };

  const subject = typeof payload.sub === 'string' ? payload.sub : '';
  const hasRole = (payload as Record<string, unknown>)['role'] !== undefined;
  if (hasRole || !CUSTOMER_SUBJECT.test(subject) || subject.toLowerCase().startsWith('guest')) {
    return { ok: false, reason: 'not_customer' };
  }
  return { ok: true, customerCode: subject };
};
