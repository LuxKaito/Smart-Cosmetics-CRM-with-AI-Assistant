import { buildSepayQrUrl, paymentDueAt } from './sepay-qr.util';

describe('buildSepayQrUrl', () => {
  it('ảnh QR của SePay với tài khoản, ngân hàng, số tiền và nội dung là mã đơn', () => {
    const url = buildSepayQrUrl({
      accountNumber: '0123456789',
      bankCode: 'MBBank',
      amount: 255_000,
      content: 'DH001430',
    });

    expect(url).toBe('https://qr.sepay.vn/img?acc=0123456789&bank=MBBank&amount=255000&des=DH001430');
  });

  it('mã hoá ký tự đặc biệt trong tham số', () => {
    const url = buildSepayQrUrl({
      accountNumber: '0123',
      bankCode: 'MB Bank',
      amount: 1000,
      content: 'DH001430 thanh toan',
    });

    expect(new URL(url as string).searchParams.get('des')).toBe('DH001430 thanh toan');
    expect(new URL(url as string).searchParams.get('bank')).toBe('MB Bank');
    expect(url).not.toContain(' ');
  });

  it('cửa hàng chưa cấu hình số tài khoản: không có ảnh QR (không bịa tài khoản nhận tiền)', () => {
    expect(buildSepayQrUrl({ accountNumber: '', bankCode: 'MBBank', amount: 1000, content: 'DH001430' })).toBeNull();
  });

  it('không còn gì phải trả: không có ảnh QR', () => {
    expect(buildSepayQrUrl({ accountNumber: '0123', bankCode: 'MBBank', amount: 0, content: 'DH001430' })).toBeNull();
  });
});

describe('paymentDueAt', () => {
  it('hạn chuyển khoản = lúc đặt + số phút giữ đơn', () => {
    expect(paymentDueAt(new Date('2026-11-26T03:00:00.000Z'), 30).toISOString()).toBe('2026-11-26T03:30:00.000Z');
  });
});
