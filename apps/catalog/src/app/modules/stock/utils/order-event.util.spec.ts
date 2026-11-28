import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import { parseOrderStatusEvent, stockActionFor } from './order-event.util';

describe('stockActionFor', () => {
  it('đơn đã giao thì chốt phần giữ hàng thành đã bán', () => {
    expect(stockActionFor(ORDER_STATUS.DELIVERED)).toBe('COMMIT');
  });

  it('đơn bị huỷ hoặc bị bỏ dở thì trả hàng về kho', () => {
    expect(stockActionFor(ORDER_STATUS.CANCELLED)).toBe('RELEASE');
    expect(stockActionFor(ORDER_STATUS.ABORTED)).toBe('RELEASE');
  });

  it.each([
    ORDER_STATUS.INITIALIZING,
    ORDER_STATUS.PENDING_PAYMENT,
    ORDER_STATUS.PENDING_CONFIRMATION,
    ORDER_STATUS.CONFIRMED,
    ORDER_STATUS.SHIPPING,
    ORDER_STATUS.RETURNED,
  ])('trạng thái %s không đụng tới tồn kho: hàng vẫn đang được giữ cho đơn', (status) => {
    expect(stockActionFor(status)).toBeNull();
  });
});

describe('parseOrderStatusEvent', () => {
  it('lấy mã đơn (viết hoa, bỏ khoảng trắng) và trạng thái từ sự kiện của order', () => {
    expect(
      parseOrderStatusEvent({ orderCode: ' dh001500 ', status: 'DELIVERED', customerCode: 'KH0001', items: [] }),
    ).toEqual({ orderCode: 'DH001500', status: ORDER_STATUS.DELIVERED });
  });

  it('nhận cả sự kiện tới dưới dạng chuỗi JSON', () => {
    expect(parseOrderStatusEvent(JSON.stringify({ orderCode: 'DH001501', status: 'CANCELLED' }))).toEqual({
      orderCode: 'DH001501',
      status: ORDER_STATUS.CANCELLED,
    });
  });

  it.each([
    ['không phải object', 42],
    ['null', null],
    ['chuỗi không phải JSON', 'DH001500 DELIVERED'],
    ['thiếu mã đơn', { status: 'DELIVERED' }],
    ['mã đơn rỗng', { orderCode: '  ', status: 'DELIVERED' }],
    ['thiếu trạng thái', { orderCode: 'DH001500' }],
    ['trạng thái lạ', { orderCode: 'DH001500', status: 'Hoàn thành' }],
  ])('trả null khi %s, để consumer bỏ qua thay vì nhận lại mãi một sự kiện hỏng', (_label, payload) => {
    expect(parseOrderStatusEvent(payload)).toBeNull();
  });
});
