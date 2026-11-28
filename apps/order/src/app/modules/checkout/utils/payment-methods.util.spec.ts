import { PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { enabledPaymentMethods } from './payment-methods.util';

describe('enabledPaymentMethods', () => {
  it('chỉ trả phương thức đang bật trong cài đặt, theo thứ tự COD rồi SEPAY', () => {
    expect(enabledPaymentMethods({ cod: true, sepay: true })).toEqual([PAYMENT_METHOD.COD, PAYMENT_METHOD.SEPAY]);
    expect(enabledPaymentMethods({ cod: false, sepay: true })).toEqual([PAYMENT_METHOD.SEPAY]);
    expect(enabledPaymentMethods({ cod: true, sepay: false })).toEqual([PAYMENT_METHOD.COD]);
  });

  it('chỉ giá trị true mới là bật; thiếu cài đặt thì không bật gì (không tự đoán)', () => {
    expect(enabledPaymentMethods({ cod: 'true', sepay: 1 } as never)).toEqual([]);
    expect(enabledPaymentMethods(undefined as never)).toEqual([]);
  });
});
