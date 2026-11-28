import { createHash, randomBytes } from 'crypto';

/** Mã xác thực gốc (gửi trong thư) và băm của nó (lưu trong database). */
export interface VerificationToken {
  token: string;
  tokenHash: string;
}

export const hashVerificationToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** 32 byte ngẫu nhiên dạng hex (64 ký tự), đủ dài để không đoán được. */
export const generateVerificationToken = (): VerificationToken => {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: hashVerificationToken(token) };
};

export const verificationExpiry = (ttlMinutes: number, now = new Date()): Date =>
  new Date(now.getTime() + ttlMinutes * 60_000);

/** Liên kết trong thư: trang verify-email của frontend đọc `token` rồi gọi GET /auth/verify-email. */
export const buildVerifyUrl = (frontendUrl: string, token: string): string =>
  `${frontendUrl.replace(/\/+$/, '')}/verify-email?token=${encodeURIComponent(token)}`;

export type VerificationTokenState = 'valid' | 'expired' | 'used' | 'invalid';

/** Mã không tồn tại là `invalid`, đã dùng là `used`; mã chưa dùng nhưng quá hạn là `expired` (người dùng cần xin gửi lại). */
export const verificationTokenState = (
  row: { expiresAt: Date; usedAt: Date | null } | null | undefined,
  now = new Date(),
): VerificationTokenState => {
  if (!row) return 'invalid';
  if (row.usedAt) return 'used';
  return row.expiresAt.getTime() <= now.getTime() ? 'expired' : 'valid';
};
