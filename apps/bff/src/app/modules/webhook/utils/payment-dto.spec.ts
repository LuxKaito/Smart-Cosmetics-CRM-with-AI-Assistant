import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MarkRefundedDto, StaffOrderListQueryDto } from '@common/interfaces/gateway/order/order.dto';
import { ResolveUnmatchedTransferDto, SepayWebhookDto } from '@common/interfaces/gateway/payment/payment.dto';

/** Kiểm như ValidationPipe của BFF: chuyển kiểu rồi kiểm ràng buộc. */
const check = async <T extends object>(type: new () => T, body: Record<string, unknown>) => {
  const dto = plainToInstance(type, body);
  const errors = await validate(dto);
  return { dto, fields: errors.map((error) => error.property) };
};

describe('SepayWebhookDto', () => {
  const body = { id: 92704, content: 'LB001430', transferAmount: 250000 };

  it('thiếu transferType: vẫn hợp lệ (order coi là tiền vào)', async () => {
    const { dto, fields } = await check(SepayWebhookDto, body);
    expect(fields).toEqual([]);
    expect(dto.transferType ?? 'in').toBe('in');
  });

  it('transferType viết hoa vẫn nhận; giá trị lạ bị từ chối', async () => {
    expect((await check(SepayWebhookDto, { ...body, transferType: 'OUT' })).dto.transferType).toBe('out');
    expect((await check(SepayWebhookDto, { ...body, transferType: 'sideways' })).fields).toContain('transferType');
  });
});

describe('ResolveUnmatchedTransferDto: "Gắn vào đơn" nhận cả DH… lẫn LB…', () => {
  it.each(['DH001430', 'LB001430', 'lb001430', ' dh0014301 '])('%s hợp lệ', async (orderCode) => {
    expect((await check(ResolveUnmatchedTransferDto, { action: 'MATCH', orderCode })).fields).toEqual([]);
  });

  it.each(['HT001430', 'LB0014', 'XLB001430', ''])('%s bị từ chối', async (orderCode) => {
    expect((await check(ResolveUnmatchedTransferDto, { action: 'MATCH', orderCode })).fields).toContain('orderCode');
  });
});

describe('StaffOrderListQueryDto.refundRequired (lọc "Cần hoàn tiền")', () => {
  it('đọc đúng chuỗi true / false của query', async () => {
    expect((await check(StaffOrderListQueryDto, { refundRequired: 'true' })).dto.refundRequired).toBe(true);
    expect((await check(StaffOrderListQueryDto, { refundRequired: 'false' })).dto.refundRequired).toBe(false);
    expect((await check(StaffOrderListQueryDto, { refundRequired: 'yes' })).fields).toContain('refundRequired');
  });
});

describe('StaffOrderListQueryDto.paymentStatus (lọc thanh toán, một hoặc nhiều trạng thái)', () => {
  it('một giá trị thành mảng, viết thường vẫn nhận', async () => {
    const { dto, fields } = await check(StaffOrderListQueryDto, { paymentStatus: 'paid' });
    expect(fields).toEqual([]);
    expect(dto.paymentStatus).toEqual(['PAID']);
  });

  it('"Chưa thanh toán": danh sách cách dấu phẩy hoặc lặp tham số, bỏ trùng và phần rỗng', async () => {
    expect((await check(StaffOrderListQueryDto, { paymentStatus: 'UNPAID, pending,' })).dto.paymentStatus).toEqual([
      'UNPAID',
      'PENDING',
    ]);
    expect(
      (await check(StaffOrderListQueryDto, { paymentStatus: ['UNPAID', 'PENDING', 'unpaid'] })).dto.paymentStatus,
    ).toEqual(['UNPAID', 'PENDING']);
  });

  it('giá trị lạ hoặc danh sách rỗng bị từ chối; bỏ trống thì không lọc', async () => {
    expect((await check(StaffOrderListQueryDto, { paymentStatus: 'PAID,REFUNDED' })).fields).toContain('paymentStatus');
    expect((await check(StaffOrderListQueryDto, { paymentStatus: ',' })).fields).toContain('paymentStatus');
    const { dto, fields } = await check(StaffOrderListQueryDto, {});
    expect(fields).toEqual([]);
    expect(dto.paymentStatus).toBeUndefined();
  });
});

describe('MarkRefundedDto', () => {
  it('mã tham chiếu 3..64 ký tự, ghi chú tuỳ chọn', async () => {
    expect((await check(MarkRefundedDto, { bankReference: 'FT26333123' })).fields).toEqual([]);
    expect((await check(MarkRefundedDto, { bankReference: ' FT ' })).fields).toContain('bankReference');
    expect((await check(MarkRefundedDto, { bankReference: 'F'.repeat(65) })).fields).toContain('bankReference');
  });
});
