// Chạy: node --test tools/demo
const test = require('node:test');
const assert = require('node:assert/strict');
const { planHistory, paymentOf, parseArgs, transferOf } = require('./demo-order-history');

const products = Array.from({ length: 12 }, (_, index) => ({
  productCode: `SP${String(index + 1).padStart(6, '0')}`,
  name: `Sản phẩm ${index + 1}`,
  image: `https://cdn.example/${index + 1}.png`,
  unitPrice: 50000 + index * 10000,
}));
const now = new Date('2026-12-01T17:00:00Z'); // 00:00 ngày 02/12 giờ VN
const plan = () => planHistory({ now, products, customerCode: 'KH0470', staff: '3' });
const vnMonth = (date) => new Date(date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 7);

test('2 đơn tháng 9, 3 đơn tháng 10, 6 đơn tháng 11; mọi mốc cũ hơn 26 giờ', () => {
  const orders = plan();
  const counts = {};
  for (const order of orders) counts[vnMonth(order.createdAt)] = (counts[vnMonth(order.createdAt)] ?? 0) + 1;
  assert.deepEqual(counts, { '2026-09': 2, '2026-10': 3, '2026-11': 6 });
  for (const order of orders) {
    for (const step of order.steps) assert.ok(now - step.at >= 26 * 3600 * 1000);
  }
  const times = orders.map((order) => order.createdAt.getTime());
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
});

test('một đơn khách huỷ, còn lại đã giao; COD và SePay xen kẽ; tiền khớp', () => {
  const orders = plan();
  const cancelled = orders.filter((order) => order.cancelled);
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].paymentMethod, 'COD');
  for (const order of orders) {
    const last = order.steps[order.steps.length - 1].status;
    assert.equal(last, order.cancelled ? 'CANCELLED' : 'DELIVERED');
    const subtotal = order.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    assert.equal(order.subtotal, subtotal);
    assert.equal(order.totalAmount, subtotal + order.shippingFee);
  }
  assert.deepEqual(
    orders.slice(0, 4).map((order) => order.paymentMethod),
    ['COD', 'SEPAY', 'COD', 'SEPAY'],
  );
});

test('SePay thu tiền khi hệ thống nhận chuyển khoản, COD thu khi giao, đơn huỷ không thu', () => {
  const orders = plan();
  const sepay = orders.find((order) => order.paymentMethod === 'SEPAY' && !order.cancelled);
  assert.equal(paymentOf(sepay).paidAt, sepay.steps.find((step) => step.by === 'SYSTEM').at);
  const cod = orders.find((order) => order.paymentMethod === 'COD' && !order.cancelled);
  assert.equal(paymentOf(cod).paidAt, cod.steps[cod.steps.length - 1].at);
  const cancelled = orders.find((order) => order.cancelled);
  assert.deepEqual(paymentOf(cancelled), {
    orderStatus: 'CANCELLED',
    paymentStatus: 'CANCELLED',
    recordStatus: 'CANCELLED',
    paidAt: null,
  });
});

test('chạy lại cho cùng kế hoạch; thiếu sản phẩm hoặc email thì báo lỗi', () => {
  assert.deepEqual(plan(), plan());
  assert.throws(() => planHistory({ now, products: products.slice(0, 3), customerCode: 'KH0470', staff: '3' }));
  assert.throws(() => parseArgs(['--apply']));
  assert.deepEqual(parseArgs(['--email', 'A@B.VN', '--apply']), { apply: true, email: 'a@b.vn' });
});

test('transferOf: dòng chuyển khoản SePay giống webhook thật, cùng dạng với đơn mẫu', () => {
  const paidAt = new Date('2026-10-06T05:04:00.250Z');
  const transfer = transferOf({ orderCode: 'DH001500', amount: 58000, paidAt, gateway: 'MBBank', accountNumber: '' });
  assert.equal(transfer.sepayId, 'SEED-DH001500');
  assert.equal(transfer.content, 'LB001500 thanh toan don hang');
  assert.match(transfer.reference, /^FT\d{9}$/);
  assert.equal(transfer.transactionDate.toISOString(), '2026-10-06T05:04:00.000Z');
  assert.equal(transfer.raw.transactionDate, '2026-10-06 12:04:00');
  assert.equal(transfer.raw.description, 'BankAPINotify LB001500 thanh toan don hang');
  assert.deepEqual(
    transferOf({ orderCode: 'DH001500', amount: 1, paidAt, gateway: 'x', accountNumber: '' }).reference,
    transfer.reference,
  );
});
