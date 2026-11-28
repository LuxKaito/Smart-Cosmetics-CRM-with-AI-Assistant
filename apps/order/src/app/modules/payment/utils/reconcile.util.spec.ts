import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import {
  checkResolveAction,
  reconcileLabelOf,
  ReconcileTransfer,
  refundAtOrderOf,
  transferActionsOf,
} from './reconcile.util';

const transfer = (overrides: Partial<ReconcileTransfer> = {}): ReconcileTransfer => ({
  status: 'UNMATCHED',
  issue: 'NO_ORDER_CODE',
  resolvedAt: null,
  order: null,
  ...overrides,
});

const underpaid = (orderStatus: ORDER_STATUS, refundRequired = false, resolvedAt: Date | null = null) =>
  transfer({ status: 'MATCHED', issue: 'UNDERPAID', resolvedAt, order: { orderStatus, refundRequired } });

const overpaid = (resolvedAt: Date | null = null) =>
  transfer({
    status: 'MATCHED',
    issue: 'OVERPAID',
    resolvedAt,
    order: { orderStatus: ORDER_STATUS.PENDING_CONFIRMATION, refundRequired: resolvedAt === null },
  });

describe('transferActionsOf', () => {
  it('khoản chưa khớp: gắn vào đơn, đã hoàn tiền, bỏ qua', () => {
    expect(transferActionsOf(transfer())).toEqual(['MATCH', 'REFUNDED', 'IGNORE']);
    expect(transferActionsOf(transfer({ issue: 'OTHER_ACCOUNT' }))).toEqual(['MATCH', 'REFUNDED', 'IGNORE']);
  });

  it('khoản đã ghi vào đơn (kể cả thiếu / thừa), đã xử lý, đã bỏ qua: không có thao tác (frontend tắt nút "Xử lý")', () => {
    expect(transferActionsOf(underpaid(ORDER_STATUS.PENDING_PAYMENT))).toEqual([]);
    expect(transferActionsOf(overpaid())).toEqual([]);
    expect(transferActionsOf(transfer({ status: 'MATCHED', issue: null }))).toEqual([]);
    expect(transferActionsOf(transfer({ status: 'RESOLVED' }))).toEqual([]);
    expect(transferActionsOf(transfer({ status: 'IGNORED', issue: 'OUTGOING' }))).toEqual([]);
  });
});

describe('checkResolveAction', () => {
  it('khoản chưa khớp: mọi thao tác hợp lệ', () => {
    expect(checkResolveAction(transfer(), 'MATCH')).toBeNull();
    expect(checkResolveAction(transfer(), 'IGNORE')).toBeNull();
    expect(checkResolveAction(transfer(), 'REFUNDED')).toBeNull();
  });

  it('khoản thừa tiền: không bỏ qua, không đánh dấu hoàn, không gắn lại (hoàn ở đơn)', () => {
    expect(checkResolveAction(overpaid(), 'IGNORE')).toBe('INVALID_TRANSFER_ACTION');
    expect(checkResolveAction(overpaid(), 'REFUNDED')).toBe('INVALID_TRANSFER_ACTION');
    expect(checkResolveAction(overpaid(), 'MATCH')).toBe('INVALID_TRANSFER_ACTION');
  });

  it('khoản chuyển thiếu: không có thao tác trên khoản', () => {
    expect(checkResolveAction(underpaid(ORDER_STATUS.PENDING_PAYMENT), 'IGNORE')).toBe('INVALID_TRANSFER_ACTION');
  });

  it('khoản đã khớp gọn, đã xử lý, đã bỏ qua: đã xử lý rồi', () => {
    expect(checkResolveAction(transfer({ status: 'MATCHED', issue: null }), 'IGNORE')).toBe(
      'BANK_TRANSFER_ALREADY_RESOLVED',
    );
    expect(checkResolveAction(transfer({ status: 'RESOLVED' }), 'REFUNDED')).toBe('BANK_TRANSFER_ALREADY_RESOLVED');
    expect(checkResolveAction(transfer({ status: 'IGNORED' }), 'MATCH')).toBe('BANK_TRANSFER_ALREADY_RESOLVED');
  });
});

describe('reconcileLabelOf: khoản thiếu / thừa suy ra từ đơn lúc đọc', () => {
  it('khoản chuyển thiếu của đơn còn chờ: chờ khách chuyển nốt', () => {
    expect(reconcileLabelOf(underpaid(ORDER_STATUS.PENDING_PAYMENT))).toBe('Chờ khách chuyển nốt');
  });

  it('khoản chuyển thiếu của đơn đã huỷ: hoàn tiền ở đơn; đơn đã hoàn thì báo đã hoàn', () => {
    expect(reconcileLabelOf(underpaid(ORDER_STATUS.CANCELLED, true))).toBe('Đơn đã huỷ, hoàn tiền ở đơn');
    expect(refundAtOrderOf(underpaid(ORDER_STATUS.CANCELLED, true))).toBe(true);
    expect(reconcileLabelOf(underpaid(ORDER_STATUS.CANCELLED, false, new Date()))).toBe('Đã hoàn tiền ở đơn');
    expect(refundAtOrderOf(underpaid(ORDER_STATUS.CANCELLED, false, new Date()))).toBe(false);
  });

  it('khoản chuyển thiếu của đơn còn chờ không phải hoàn ở đơn', () => {
    expect(refundAtOrderOf(underpaid(ORDER_STATUS.PENDING_PAYMENT))).toBe(false);
  });

  it('khoản thừa: hoàn phần thừa ở đơn, rồi đã hoàn', () => {
    expect(reconcileLabelOf(overpaid())).toBe('Chuyển thừa, hoàn phần thừa ở đơn');
    expect(refundAtOrderOf(overpaid())).toBe(true);
    expect(reconcileLabelOf(overpaid(new Date()))).toBe('Đã hoàn tiền ở đơn');
    expect(refundAtOrderOf(overpaid(new Date()))).toBe(false);
  });

  it('lý do khác: nhãn chung; không có lý do: null', () => {
    expect(reconcileLabelOf(transfer({ issue: 'OTHER_ACCOUNT' }))).toBe(
      'Tiền vào tài khoản khác tài khoản nhận của cửa hàng',
    );
    expect(reconcileLabelOf(transfer({ status: 'IGNORED', issue: 'ZERO_AMOUNT' }))).toBe('Số tiền 0');
    expect(reconcileLabelOf(transfer({ status: 'MATCHED', issue: null }))).toBeNull();
  });
});
