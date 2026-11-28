// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { countsAsSold, soldByProduct } = require('./catalog-sales');

const order = (status, items, id = 'DH000001') => ({ order_id: id, status, items });
const line = (product_id, quantity) => ({ product_id, quantity });

test('countsAsSold: đơn hoàn thành và đang giao được tính; đơn huỷ, trả hàng thì không', () => {
  assert.equal(countsAsSold('Hoàn thành'), true);
  assert.equal(countsAsSold('Đang giao'), true);
  assert.equal(countsAsSold('Đã huỷ'), false);
  assert.equal(countsAsSold('Đã trả hàng'), false);
});

test('countsAsSold: nhận cả hai cách đặt dấu "huỷ"/"hủy" và chuỗi Unicode dạng tách dấu', () => {
  assert.equal(countsAsSold('Đã hủy'), false);
  assert.equal(countsAsSold('Đã huỷ'.normalize('NFD')), false);
  assert.equal(countsAsSold('  đã trả hàng '), false);
});

test('soldByProduct: cộng số lượng theo mã sản phẩm qua mọi đơn được tính', () => {
  const { sold, orderCodes } = soldByProduct([
    order('Hoàn thành', [line('SP000001', 2), line('SP000002', 1)], 'DH000001'),
    order('Đang giao', [line('SP000001', 3)], 'DH000002'),
    order('Đã huỷ', [line('SP000001', 50)], 'DH000003'),
    order('Đã trả hàng', [line('SP000002', 50)], 'DH000004'),
  ]);

  assert.deepEqual([...sold.entries()].sort(), [
    ['SP000001', 5],
    ['SP000002', 1],
  ]);
  // Mã của MỌI đơn trong file, kể cả đơn không được tính, để không cộng trùng phần giữ hàng của chính các đơn đó.
  assert.deepEqual(orderCodes, ['DH000001', 'DH000002', 'DH000003', 'DH000004']);
});

test('soldByProduct: chuẩn hoá mã, bỏ dòng thiếu mã hoặc số lượng không phải số nguyên dương', () => {
  const { sold } = soldByProduct([
    order('Hoàn thành', [
      line(' sp000009 ', 1),
      line('SP000009', '2'),
      line('', 5),
      line('SP000010', 0),
      line('SP000010', 1.5),
      line('SP000010', -1),
    ]),
    order('Hoàn thành', null),
    { status: 'Hoàn thành' },
  ]);

  assert.deepEqual([...sold.entries()], [['SP000009', 3]]);
});

test('soldByProduct: chạy lại trên cùng dữ liệu cho cùng kết quả', () => {
  const orders = [order('Hoàn thành', [line('SP000001', 2)]), order('Đang giao', [line('SP000003', 4)])];
  assert.deepEqual([...soldByProduct(orders).sold], [...soldByProduct(orders).sold]);
});
