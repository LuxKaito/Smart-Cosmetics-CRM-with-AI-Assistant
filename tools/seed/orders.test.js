// Chạy: node --test tools/seed/orders.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  latestTimestamp,
  nextSequenceValue,
  orderCodeNumber,
  resolveStaff,
  withStaff,
  STAFF_EMAIL,
  STAFF_ID,
} = require('./orders');

// Một đơn của bộ dữ liệu (shop/orders.ndjson.gz), rút gọn; dữ liệu giả.
const order = () => ({
  order_code: 'DH000001',
  handled_by: STAFF_ID,
  refunded_by: STAFF_EMAIL,
  created_at: '2025-10-06 05:00:00+00',
  updated_at: '2025-10-08 09:00:00+00',
  items: [{ product_code: 'SP000001', created_at: '2025-10-06 05:00:00+00' }],
  payments: [
    {
      method: 'SEPAY',
      paid_at: '2025-10-06 05:04:00+00',
      bank_transfers: [{ resolved_by: STAFF_EMAIL, raw: { transactionDate: '2099-01-01 00:00:00' } }],
    },
  ],
  history: [
    { status: 'PENDING', changed_by: 'KH0119', created_at: '2025-10-06 05:00:00+00' },
    { status: 'CONFIRMED', changed_by: STAFF_ID, created_at: '2025-10-06 08:00:00+00' },
    { status: 'CANCELLED', changed_by: 'SYSTEM', created_at: '2025-10-08 09:00:00+00' },
  ],
});

test('orderCodeNumber và nextSequenceValue: sequence chỉ tiến, đơn mới nhận mã sau đơn mẫu và sau mã đang có', () => {
  assert.equal(orderCodeNumber('DH001429'), 1429);
  assert.equal(orderCodeNumber('LB123'), null);
  // Sequence mới chưa gọi lần nào: last_value = 1430, is_called = false -> giá trị kế tiếp là 1430.
  assert.equal(nextSequenceValue({ lastValue: 1430, isCalled: false }, 1429, 0), 1430);
  assert.equal(nextSequenceValue({ lastValue: 1505, isCalled: true }, 1429, 1505), 1506);
  assert.equal(nextSequenceValue({ lastValue: 1, isCalled: true }, 1429, 0), 1430);
  assert.equal(nextSequenceValue({ lastValue: 1430, isCalled: false }, 1429, 1600), 1601);
});

test('withStaff: thay ký hiệu nhân viên ở người xử lý, người hoàn tiền, chuyển khoản và lịch sử; giữ mã khách, SYSTEM', () => {
  const staff = { id: '7', email: 'staff@example.test' };
  const resolved = withStaff(order(), staff);
  assert.equal(resolved.handled_by, '7');
  assert.equal(resolved.refunded_by, 'staff@example.test');
  assert.equal(resolved.payments[0].bank_transfers[0].resolved_by, 'staff@example.test');
  assert.deepEqual(
    resolved.history.map((row) => row.changed_by),
    ['KH0119', '7', 'SYSTEM'],
  );
  assert.equal(resolveStaff(null, staff), null);
  // Không sửa bản gốc.
  assert.equal(order().handled_by, STAFF_ID);
});

test('latestTimestamp: mốc mới nhất của đơn và dòng con, bỏ qua JSON gốc của SePay', () => {
  assert.equal(new Date(latestTimestamp([order()])).toISOString(), '2025-10-08T09:00:00.000Z');
  assert.equal(latestTimestamp([]), 0);
});
