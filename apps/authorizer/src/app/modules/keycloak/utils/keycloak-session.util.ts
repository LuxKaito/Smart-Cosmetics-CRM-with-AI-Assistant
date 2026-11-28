/**
 * Lấy id phiên từ phản hồi `GET /admin/realms/{realm}/users/{id}/sessions` (mảng UserSessionRepresentation).
 * Id này chính là claim `sid` trong access token của phiên đó, nên thu hồi theo id là chính xác tới từng phiên,
 * không phụ thuộc đồng hồ như mốc `iat` (token phát trong cùng giây với lúc thu hồi vẫn bị chặn).
 */
export const sessionIdsOf = (payload: unknown): string[] => {
  if (!Array.isArray(payload)) return [];
  const ids = payload
    .map((session) => (session as { id?: unknown } | null)?.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  return [...new Set(ids)];
};
