// Chạy: node --test tools/seed/users.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  chunk,
  customerCodeNumber,
  mapWithConcurrency,
  maxCustomerCodeNumber,
  toSeedCustomer,
  toSeedCustomers,
} = require('./users');

// Một khách của bộ dữ liệu (shop/customers.ndjson.gz); dữ liệu giả.
const row = (overrides = {}) => ({
  customer_code: 'KH0001',
  email: 'Lan.Tran@Example.com',
  name: '  Trần   Thị Lan ',
  phone: '0901234567',
  avatar_url: null,
  is_blocked: false,
  email_verified: true,
  created_at: '2024-03-15 00:00:00+00',
  addresses: [],
  ...overrides,
});

test('customerCodeNumber đọc số thứ tự, từ chối mã sai dạng', () => {
  assert.equal(customerCodeNumber('KH0400'), 400);
  assert.equal(customerCodeNumber('KH12345'), 12345);
  assert.equal(customerCodeNumber('KH400'), null);
  assert.equal(customerCodeNumber('SP000001'), null);
  assert.equal(customerCodeNumber(null), null);
});

test('toSeedCustomer giữ nguyên mã KH, chuẩn hoá email và họ tên', () => {
  const customer = toSeedCustomer(row());
  assert.equal(customer.customerCode, 'KH0001');
  assert.equal(customer.email, 'lan.tran@example.com');
  assert.equal(customer.name, 'Trần Thị Lan');
  assert.equal(customer.phone, '0901234567');
  assert.equal(customer.createdAt.toISOString(), '2024-03-15T00:00:00.000Z');
  assert.deepEqual(customer.addresses, []);
});

test('toSeedCustomer: thiếu điện thoại hay ngày tham gia thì để null', () => {
  const customer = toSeedCustomer(row({ phone: '  ', created_at: 'không phải ngày' }));
  assert.equal(customer.phone, null);
  assert.equal(customer.createdAt, null);
});

test('toSeedCustomer cắt họ tên và điện thoại theo độ dài cột', () => {
  const customer = toSeedCustomer(row({ name: 'a'.repeat(200), phone: '0'.repeat(50) }));
  assert.equal(customer.name.length, 120);
  assert.equal(customer.phone.length, 32);
});

test('toSeedCustomer báo lỗi chỉ nêu mã KH, không nêu dữ liệu cá nhân', () => {
  assert.throws(() => toSeedCustomer(row({ customer_code: 'ABC' })), /Mã khách hàng không hợp lệ/);
  assert.throws(
    () => toSeedCustomer(row({ email: 'khong-phai-email' })),
    (error) => /KH0001/.test(error.message) && !/khong-phai-email/.test(error.message),
  );
  assert.throws(() => toSeedCustomer(row({ name: ' ' })), /KH0001 thiếu họ tên/);
});

test('toSeedCustomers từ chối trùng mã và trùng email', () => {
  assert.throws(() => toSeedCustomers([row(), row({ email: 'khac@example.com' })]), /Trùng mã khách hàng KH0001/);
  assert.throws(
    () => toSeedCustomers([row(), row({ customer_code: 'KH0002', email: 'LAN.TRAN@example.com' })]),
    /KH0002 trùng email/,
  );
  assert.throws(() => toSeedCustomers({}), /phải là một mảng/);
  assert.equal(toSeedCustomers([row(), row({ customer_code: 'KH0002', email: 'b@example.com' })]).length, 2);
});

test('maxCustomerCodeNumber: sequence phải đứng sau số này', () => {
  assert.equal(
    maxCustomerCodeNumber([{ customerCode: 'KH0007' }, { customerCode: 'KH0400' }, { customerCode: 'KH0012' }]),
    400,
  );
  assert.equal(maxCustomerCodeNumber([]), 0);
});

test('chunk chia đều, phần cuối có thể ngắn hơn', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
});

test('mapWithConcurrency giữ thứ tự kết quả và không vượt giới hạn chạy cùng lúc', async () => {
  let running = 0;
  let peak = 0;
  const results = await mapWithConcurrency([5, 1, 3, 2, 4], 2, async (value) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, value));
    running -= 1;
    return value * 10;
  });
  assert.deepEqual(results, [50, 10, 30, 20, 40]);
  assert.ok(peak <= 2);
  assert.deepEqual(await mapWithConcurrency([], 3, async () => 1), []);
});
