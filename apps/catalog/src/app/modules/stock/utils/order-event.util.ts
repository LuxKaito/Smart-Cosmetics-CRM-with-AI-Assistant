import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { normalizeOrderCode } from './stock.util';

export type StockAction = 'COMMIT' | 'RELEASE';

export interface OrderStatusChange {
  orderCode: string;
  status: ORDER_STATUS;
}

/**
 * Trạng thái mới của đơn -> việc cần làm với phần hàng đang giữ (mục 6.6, 7.4 của tài liệu thiết kế).
 * `null`: không làm gì, hàng vẫn được giữ cho đơn. ABORTED (saga đặt hàng bỏ dở) được xử lý như huỷ: bình thường
 * order đã tự gọi trả hàng qua TCP, lần trả thứ hai ở đây không còn gì để trả nên vô hại.
 */
export const stockActionFor = (status: ORDER_STATUS): StockAction | null => {
  switch (status) {
    case ORDER_STATUS.DELIVERED:
      return 'COMMIT';
    case ORDER_STATUS.CANCELLED:
    case ORDER_STATUS.ABORTED:
      return 'RELEASE';
    default:
      return null;
  }
};

/**
 * Đọc phần cần dùng của sự kiện `order-status-changed`. Trả `null` khi sự kiện không đọc được: consumer ghi log rồi
 * bỏ qua, vì nhận lại một sự kiện hỏng bao nhiêu lần cũng không xử lý được.
 */
export const parseOrderStatusEvent = (payload: unknown): OrderStatusChange | null => {
  let event = payload;
  if (typeof payload === 'string') {
    try {
      event = JSON.parse(payload);
    } catch {
      return null;
    }
  }
  if (typeof event !== 'object' || event === null) return null;

  const { orderCode, status } = event as { orderCode?: unknown; status?: unknown };
  const code = normalizeOrderCode(orderCode);
  if (!code || typeof status !== 'string') return null;
  if (!(Object.values(ORDER_STATUS) as string[]).includes(status)) return null;

  return { orderCode: code, status: status as ORDER_STATUS };
};
