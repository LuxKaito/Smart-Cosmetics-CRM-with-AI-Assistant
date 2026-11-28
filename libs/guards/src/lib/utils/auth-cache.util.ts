import { createHash } from 'crypto';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';

// Khoá và quy tắc của bộ đệm xác thực trong Redis. Guard của BFF (đọc, ghi mục đệm) và authorizer (thu hồi) cùng dùng
// các hàm này, nên hai tiến trình luôn tính ra cùng một khoá.

/** Mục đệm của một access token. */
export interface AuthCacheEntry {
  user: AuthorizedUser;
  /** Thế hệ đệm của người dùng tại lúc lưu; null khi chưa từng bị thu hồi. */
  generation: string | null;
}

/** Không bao giờ lưu token gốc làm khoá: ai đọc được Redis cũng không lấy lại được token. */
export const tokenCacheKey = (token: string): string =>
  'auth:token:' + createHash('sha256').update(token).digest('hex');

/**
 * "Thế hệ đệm" của một người dùng (theo id Keycloak). Authorizer đổi giá trị này khi khoá tài khoản, đổi vai trò,
 * đăng xuất; mọi mục đệm lưu ở thế hệ cũ lập tức bị coi là trượt mà không phải biết người đó đang có những token nào.
 */
export const userGenerationKey = (keycloakUserId: string): string => 'auth:gen:' + keycloakUserId;

/** Mốc thời gian (giây): access token phát trước mốc này của người dùng bị từ chối (đổi mật khẩu, khoá tài khoản). */
export const notBeforeKey = (keycloakUserId: string): string => 'auth:not-before:' + keycloakUserId;

/** Phiên Keycloak (claim `sid`) đã đăng xuất; access token của phiên đó bị từ chối dù chữ ký còn hợp lệ. */
export const revokedSessionKey = (sessionId: string): string => 'auth:revoked-session:' + sessionId;

/** Thời hạn lưu đệm: không dài hơn mức tối đa và không dài hơn thời gian sống còn lại của token. 0 nghĩa là không lưu. */
export const cacheTtlMs = (expiresAtSeconds: number | undefined, maxTtlMs: number, nowMs = Date.now()): number => {
  if (!expiresAtSeconds) return 0;
  return Math.max(0, Math.min(maxTtlMs, expiresAtSeconds * 1000 - nowMs));
};

export const isCacheEntryFresh = (
  entry: AuthCacheEntry | undefined | null,
  currentGeneration: string | undefined | null,
): entry is AuthCacheEntry => !!entry?.user && (entry.generation ?? null) === (currentGeneration ?? null);

export interface UnverifiedClaims {
  sub?: string;
  sid?: string;
  exp?: number;
  iat?: number;
}

/**
 * Đọc vài claim của JWT mà KHÔNG kiểm chữ ký. Chỉ dùng để tính khoá Redis (không bao giờ để quyết định cho qua):
 * nhờ vậy Guard lấy mục đệm và thế hệ đệm trong một lượt đọc.
 */
export const unverifiedClaims = (token: string): UnverifiedClaims => {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const claims: UnverifiedClaims = {};
    if (typeof payload['sub'] === 'string') claims.sub = payload['sub'];
    if (typeof payload['sid'] === 'string') claims.sid = payload['sid'];
    if (typeof payload['exp'] === 'number') claims.exp = payload['exp'];
    if (typeof payload['iat'] === 'number') claims.iat = payload['iat'];
    return claims;
  } catch {
    return {};
  }
};

/**
 * Token chắc chắn không dùng được mà không cần hỏi authorizer: không phải JWT, thiếu `sub` hay `exp`, hoặc đã quá hạn.
 * Chỉ dùng để TỪ CHỐI sớm (đỡ một lời gọi gRPC và không phụ thuộc authorizer với token rác); token qua được bước này
 * vẫn phải được authorizer kiểm chữ ký.
 */
export const isObviouslyInvalid = (token: string, nowMs = Date.now()): boolean => {
  const claims = unverifiedClaims(token);
  return !claims.sub || !claims.exp || claims.exp * 1000 <= nowMs;
};
