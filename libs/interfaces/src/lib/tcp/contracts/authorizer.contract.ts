// Hợp đồng TCP mà authorizer cung cấp cho dịch vụ khác.

/** Dịch vụ nội bộ được xin token chatbot của riêng nó (gọi các đường `/internal/*` của chatbot). */
export type ChatbotServiceName = 'ai-bridge';

/**
 * authorizer.create_chatbot_token. Có serviceName thì ký token dịch vụ; có staffUserId thì ký token nhân viên;
 * không thì có customerCode ký cho khách đó, không nữa thì ký token khách vãng lai. Mỗi yêu cầu chỉ được mang một loại.
 */
export interface CreateChatbotTokenTcpRequest {
  customerCode?: string | null;
  /** Mã phiên của khách vãng lai; token mang sub = "guest:<guestId>". */
  guestId?: string;
  /**
   * Token dịch vụ: sub = "service:<serviceName>", role = "service", hạn tối đa 5 phút. Chỉ nhận tên trong
   * ChatbotServiceName; không đi kèm customerCode hay guestId.
   */
  serviceName?: ChatbotServiceName;
  /**
   * Token nhân viên (trang lịch hẹn của nhân viên gọi `/staff/*` của chatbot): sub = "staff:<staffUserId>",
   * role = "staff", hạn như token khách. staffUserId là users.id của user-access; không đi kèm loại nào khác.
   */
  staffUserId?: string;
}

export interface CreateChatbotTokenTcpResponse {
  token: string;
  /** Số giây còn hiệu lực. */
  expiresIn: number;
}
