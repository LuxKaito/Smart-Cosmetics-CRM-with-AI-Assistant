/** Tên trường mà giá trị không bao giờ được ghi ra log. */
const SECRET_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'accessToken',
  'refreshToken',
  'token',
  'code',
  'clientSecret',
]);

const MASK = '***';

/** Bản sao của `value` với mọi trường nhạy cảm (ở bất kỳ độ sâu nào) bị thay bằng `***`. */
export const redactSecrets = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value === null || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      SECRET_KEYS.has(key) && item !== null && item !== undefined && item !== '' ? MASK : redactSecrets(item),
    ]),
  );
};
