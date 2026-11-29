import { createHash, randomBytes } from 'crypto';

/** Mã đặt lại mật khẩu gốc (gửi trong thư) và băm của nó (lưu trong database). */
export interface PasswordResetSecret {
  token: string;
  tokenHash: string;
}

/** Giới hạn gửi thư đặt lại mật khẩu cho MỘT email (mục Quên mật khẩu của thiết kế). */
export interface PasswordResetLimits {
  /** Số thư tối đa trong 60 phút gần nhất. */
  maxPerHour: number;
  /** Khoảng cách tối thiểu giữa hai thư, giây. */
  cooldownSeconds: number;
}

export const hashPasswordResetToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** 32 byte ngẫu nhiên dạng base64url (43 ký tự, dùng thẳng trong URL được); database chỉ giữ băm SHA-256 dạng hex. */
export const generatePasswordResetToken = (): PasswordResetSecret => {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashPasswordResetToken(token) };
};

/** Liên kết trong thư: trang reset-password của frontend đọc `token` rồi gọi POST /auth/reset-password. */
export const buildResetUrl = (frontendUrl: string, token: string): string =>
  `${frontendUrl.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;

export type PasswordResetDecision = 'allowed' | 'cooldown' | 'hourly_limit';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Có được gửi thêm một thư đặt lại mật khẩu không, dựa vào thời điểm tạo các mã đã phát cho người dùng (mỗi mã là một thư).
 * Hàm thuần để thử được mọi mốc thời gian.
 */
export const passwordResetDecision = (
  issuedAt: Date[],
  limits: PasswordResetLimits,
  now = new Date(),
): PasswordResetDecision => {
  const ages = issuedAt.map((date) => now.getTime() - date.getTime()).filter((age) => age < HOUR_MS);
  if (ages.some((age) => age < limits.cooldownSeconds * 1000)) return 'cooldown';
  if (ages.length >= limits.maxPerHour) return 'hourly_limit';
  return 'allowed';
};

/** Mã còn dùng được: tồn tại, chưa dùng (hay bị vô hiệu), chưa quá hạn. Ba trường hợp còn lại bên gọi trả cùng một lỗi. */
export const isPasswordResetTokenUsable = (
  row: { expiresAt: Date; usedAt: Date | null } | null | undefined,
  now = new Date(),
): boolean => !!row && !row.usedAt && row.expiresAt.getTime() > now.getTime();
