// Chạy: node --test tools/seed/orders.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  derivePaymentStatus,
  mapOrderStatus,
  mapPaymentMethod,
  nextSequenceValue,
  orderCodeNumber,
  parseShippingAddress,
  toSeedOrder,
} = require('./orders');

const row = (overrides = {}) => ({
  order_id: 'DH000001',
  customer_id: 'KH0119',
  order_date: '2025-09-16',
  status: 'Hoàn thành',
  channel: 'App',
  payment_method: 'Ví MoMo',
  shipping_address: '207 Láng Hạ, Đống Đa, Hà Nội',
  items: [
    { product_id: 'SP001962', product_name: ' Mặt Nạ  BOM ', quantity: 2, unit_price: 58000, line_total: 116000 },
  ],
  item_count: 1,
  subtotal: 116000,
  voucher_code: 'VIP15',
  discount: 17400,
  shipping_fee: 30000,
  total: 128600,
  ...overrides,
});

const customers = new Map([['KH0119', { name: 'Trần Thị Lan', email: 'lan@example.com', phone: '0901234567' }]]);

test('trạng thái đơn theo bảng của bản hướng dẫn, chấp nhận cả "huỷ" và "hủy", dạng NFD', () => {
  assert.equal(mapOrderStatus('Hoàn thành'), 'DELIVERED');
  assert.equal(mapOrderStatus('Đang giao'), 'SHIPPING');
  assert.equal(mapOrderStatus('Đã huỷ'), 'CANCELLED');
  assert.equal(mapOrderStatus('Đã hủy'), 'CANCELLED');
  assert.equal(mapOrderStatus('Đã trả hàng'.normalize('NFD')), 'RETURNED');
  assert.throws(() => mapOrderStatus('Chờ xử lý'), /trạng thái/);
});

test('phương thức thanh toán', () => {
  assert.equal(mapPaymentMethod('COD'), 'COD');
  assert.equal(mapPaymentMethod('Tiền mặt'), 'CASH');
  assert.equal(mapPaymentMethod('Chuyển khoản'), 'BANK_TRANSFER');
  assert.equal(mapPaymentMethod('Ví MoMo'), 'MOMO');
  assert.equal(mapPaymentMethod('ZaloPay'), 'ZALOPAY');
  assert.equal(mapPaymentMethod('Thẻ tín dụng'), 'CARD');
  assert.throws(() => mapPaymentMethod('PayPal'), /phương thức/);
});

test('trạng thái thanh toán suy ra: COD chưa giao thì chưa thu, đơn huỷ thì CANCELLED, còn lại đã thanh toán', () => {
  assert.equal(derivePaymentStatus('DELIVERED', 'COD'), 'PAID');
  assert.equal(derivePaymentStatus('SHIPPING', 'COD'), 'UNPAID');
  assert.equal(derivePaymentStatus('SHIPPING', 'MOMO'), 'PAID');
  assert.equal(derivePaymentStatus('SHIPPING', 'CASH'), 'PAID');
  assert.equal(derivePaymentStatus('CANCELLED', 'CARD'), 'CANCELLED');
  assert.equal(derivePaymentStatus('CANCELLED', 'COD'), 'CANCELLED');
  assert.equal(derivePaymentStatus('RETURNED', 'COD'), 'PAID');
});

test('địa chỉ "số nhà đường, quận, tỉnh" và "Nhận tại cửa hàng"', () => {
  assert.deepEqual(parseShippingAddress('207 Láng Hạ, Đống Đa, Hà Nội'), {
    addressLine: '207 Láng Hạ',
    ward: '',
    district: 'Đống Đa',
    province: 'Hà Nội',
  });
  assert.deepEqual(parseShippingAddress('Nhận tại cửa hàng'), {
    addressLine: 'Nhận tại cửa hàng',
    ward: '',
    district: '',
    province: '',
  });
  assert.deepEqual(parseShippingAddress('12 A, Phường 1, Quận 3, TP. Hồ Chí Minh'), {
    addressLine: '12 A',
    ward: 'Phường 1',
    district: 'Quận 3',
    province: 'TP. Hồ Chí Minh',
  });
});

test('mã đơn và giá trị kế tiếp của sequence (chỉ tiến, không lùi)', () => {
  assert.equal(orderCodeNumber('DH001429'), 1429);
  assert.equal(orderCodeNumber('LB123'), null);
  // Sequence mới chưa gọi lần nào: last_value = 1430, is_called = false -> giá trị kế tiếp là 1430.
  assert.equal(nextSequenceValue({ lastValue: 1430, isCalled: false }, 1429, 0), 1430);
  assert.equal(nextSequenceValue({ lastValue: 1505, isCalled: true }, 1429, 1505), 1506);
  assert.equal(nextSequenceValue({ lastValue: 1, isCalled: true }, 1429, 0), 1430);
  assert.equal(nextSequenceValue({ lastValue: 1430, isCalled: false }, 1429, 1600), 1601);
});

test('toSeedOrder giữ nguyên mã, tiền, ngày; tên và điện thoại lấy từ khách hàng', () => {
  const order = toSeedOrder(row(), customers);
  assert.equal(order.orderCode, 'DH000001');
  assert.equal(order.customerCode, 'KH0119');
  assert.equal(order.customerName, 'Trần Thị Lan');
  assert.equal(order.customerEmail, 'lan@example.com');
  assert.equal(order.shipPhone, '0901234567');
  assert.equal(order.orderStatus, 'DELIVERED');
  assert.equal(order.paymentMethod, 'MOMO');
  assert.equal(order.paymentStatus, 'PAID');
  assert.equal(order.subtotal, 116000);
  assert.equal(order.itemDiscount, 0);
  assert.equal(order.voucherDiscount, 17400);
  assert.equal(order.shippingFee, 30000);
  assert.equal(order.totalAmount, 128600);
  assert.equal(order.voucherCode, 'VIP15');
  assert.equal(order.createdAt.toISOString(), '2025-09-16T05:00:00.000Z');
  assert.equal(order.paidAt.toISOString(), order.createdAt.toISOString());
  assert.deepEqual(order.items, [
    { productCode: 'SP001962', name: 'Mặt Nạ BOM', quantity: 2, unitPrice: 58000, lineTotal: 116000 },
  ]);
});

test('toSeedOrder: khách không có trong customers.json vẫn nạp được với tên là mã khách', () => {
  const order = toSeedOrder(row({ customer_id: 'KH0999', status: 'Đang giao', payment_method: 'COD' }), customers);
  assert.equal(order.customerName, 'KH0999');
  assert.equal(order.shipPhone, '');
  assert.equal(order.paymentStatus, 'UNPAID');
  assert.equal(order.paidAt, null);
});

test('toSeedOrder: mã đơn hoặc mã khách sai dạng thì báo lỗi', () => {
  assert.throws(() => toSeedOrder(row({ order_id: 'X1' }), customers), /mã đơn/);
  assert.throws(() => toSeedOrder(row({ customer_id: null }), customers), /mã khách/);
});
