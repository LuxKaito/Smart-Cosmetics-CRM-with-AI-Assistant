// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrder, transferOf, methodOf } = require('./order-history-normalize');

const staff = { id: '3', email: 'staff@example.test' };
const cutoff = new Date('2026-12-01T00:00:00Z');
const createdAt = new Date('2026-10-10T05:00:00Z');
const codes = Array.from({ length: 2000 }, (_, index) => `DH${String(index + 1).padStart(6, '0')}`);
const codeWith = (method) => codes.find((code) => methodOf(code) === method);
const plan = (method, orderStatus, at = createdAt) =>
  planOrder(
    { orderCode: codeWith(method), customerCode: 'KH0001', createdAt: at, orderStatus, totalAmount: 250000 },
    staff,
    cutoff,
  );
const statuses = (result) => result.timeline.map((step) => step.status);

test('khoảng 60% COD, 40% SePay, cố định theo mã đơn', () => {
  const cod = codes.filter((code) => methodOf(code) === 'COD').length / codes.length;
  assert.ok(cod > 0.57 && cod < 0.63, `COD ${cod}`);
  assert.equal(methodOf('DH000123'), methodOf('DH000123'));
});

test('COD đã giao: đủ các bước, thu tiền lúc giao', () => {
  const result = plan('COD', 'DELIVERED');
  assert.deepEqual(statuses(result), ['INITIALIZING', 'PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'DELIVERED']);
  assert.equal(result.paymentStatus, 'PAID');
  assert.equal(result.recordStatus, 'PAID');
  assert.deepEqual(result.paidAt, result.timeline[4].at);
  assert.equal(result.paidAmount, 250000);
  assert.equal(result.dueAt, null);
  assert.equal(result.handledBy, '3');
});

test('SePay đã giao: chờ thanh toán, hệ thống nhận tiền, có hạn chuyển khoản', () => {
  const result = plan('SEPAY', 'DELIVERED');
  assert.deepEqual(statuses(result), [
    'INITIALIZING',
    'PENDING_PAYMENT',
    'PENDING_CONFIRMATION',
    'CONFIRMED',
    'SHIPPING',
    'DELIVERED',
  ]);
  assert.equal(result.timeline[2].by, 'SYSTEM');
  assert.equal(result.timeline[2].reason, 'Đã nhận đủ tiền chuyển khoản');
  assert.deepEqual(result.paidAt, result.timeline[2].at);
  assert.ok(result.dueAt > result.paidAt);
});

test('đang giao: COD chưa thu (payments PENDING), SePay đã thu', () => {
  const cod = plan('COD', 'SHIPPING');
  assert.equal(statuses(cod).at(-1), 'SHIPPING');
  assert.deepEqual([cod.paymentStatus, cod.recordStatus, cod.paidAt], ['UNPAID', 'PENDING', null]);
  const sepay = plan('SEPAY', 'SHIPPING');
  assert.equal(sepay.paymentStatus, 'PAID');
});

test('đã huỷ: COD khách tự huỷ có lý do; SePay quá hạn chuyển khoản', () => {
  const cod = plan('COD', 'CANCELLED');
  assert.deepEqual(statuses(cod), ['INITIALIZING', 'PENDING_CONFIRMATION', 'CANCELLED']);
  assert.equal(cod.timeline[2].by, 'KH0001');
  assert.ok(cod.cancelReason);
  assert.deepEqual([cod.paymentStatus, cod.recordStatus, cod.handledBy], ['CANCELLED', 'CANCELLED', null]);
  const sepay = plan('SEPAY', 'CANCELLED');
  assert.deepEqual(statuses(sepay), ['INITIALIZING', 'PENDING_PAYMENT', 'CANCELLED']);
  assert.equal(sepay.timeline[2].by, 'SYSTEM');
  assert.equal(sepay.cancelReason, 'Quá hạn thanh toán chuyển khoản');
  assert.deepEqual(
    [sepay.paymentStatus, sepay.recordStatus, sepay.failureReason],
    ['FAILED', 'EXPIRED', 'PAYMENT_EXPIRED'],
  );
});

test('trả hàng cũ → huỷ khi đang giao; SePay ghi đã hoàn tiền, COD không thu', () => {
  const cod = plan('COD', 'RETURNED');
  assert.equal(cod.status, 'CANCELLED');
  assert.deepEqual(statuses(cod), ['INITIALIZING', 'PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'CANCELLED']);
  assert.equal(cod.timeline[4].by, '3');
  assert.deepEqual([cod.paymentStatus, cod.refund], ['CANCELLED', null]);
  const sepay = plan('SEPAY', 'RETURNED');
  assert.equal(sepay.status, 'CANCELLED');
  assert.equal(sepay.paymentStatus, 'PAID');
  assert.match(sepay.refund.reference, /^FT\d{11}$/);
  assert.equal(sepay.refund.by, 'staff@example.test');
  assert.equal(sepay.timeline.at(-1).reason, `Đã hoàn tiền: ${sepay.refund.reference}`);
  assert.deepEqual(sepay.refund.at, sepay.timeline.at(-1).at);
});

test('đơn sát hiện tại: mọi bước dồn về trước mốc cutoff, giữ thứ tự', () => {
  const result = plan('SEPAY', 'DELIVERED', new Date(cutoff.getTime() - 3 * 3600 * 1000));
  const times = result.timeline.map((step) => step.at.getTime());
  assert.ok(times.every((time) => time <= cutoff.getTime()));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  assert.ok(result.updatedAt <= cutoff);
});

test('chuyển khoản giả lập cùng dạng webhook SePay', () => {
  const transfer = transferOf({
    orderCode: 'DH000123',
    amount: 87000,
    paidAt: new Date('2026-10-10T05:04:00Z'),
    gateway: 'MBBank',
    accountNumber: '101682004',
  });
  assert.equal(transfer.sepayId, 'SEED-DH000123');
  assert.equal(transfer.content, 'LB000123 thanh toan don hang');
  assert.equal(transfer.raw.transactionDate, '2026-10-10 12:04:00');
  assert.equal(transfer.raw.transferAmount, 87000);
  assert.match(transfer.reference, /^FT\d{9}$/);
});
