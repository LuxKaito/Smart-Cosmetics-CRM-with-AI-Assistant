// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeShiftDays, monthHistogram } = require('./order-dates-shift');

const HOUR = 60 * 60 * 1000;

test('dời số ngày nguyên lớn nhất mà đơn mới nhất vẫn cũ hơn 26 giờ', () => {
  const latest = new Date('2026-11-10T05:00:00Z'); // 12:00 giờ VN
  const now = new Date('2026-12-01T17:00:00Z'); // 00:00 ngày 02/12 giờ VN
  const days = computeShiftDays(latest, now);
  assert.equal(days, 20);
  const shifted = latest.getTime() + days * 24 * HOUR;
  assert.ok(now.getTime() - shifted >= 26 * HOUR);
  assert.ok(now.getTime() - (shifted + 24 * HOUR) < 26 * HOUR);
});

test('không dời khi đơn mẫu đã sát hiện tại hoặc ngày không hợp lệ', () => {
  const now = new Date('2026-12-02T00:00:00Z');
  assert.equal(computeShiftDays(new Date(now.getTime() - 30 * HOUR), now), 0);
  assert.equal(computeShiftDays(new Date(now.getTime() - 10 * HOUR), now), 0);
  assert.equal(computeShiftDays(new Date('x'), now), 0);
  assert.equal(computeShiftDays(null, now), 0);
});

test('đếm theo tháng giờ Việt Nam, có cộng số ngày dời', () => {
  const dates = [new Date('2026-09-30T18:00:00Z'), new Date('2026-10-15T05:00:00Z'), new Date('2026-11-10T05:00:00Z')];
  assert.deepEqual(
    [...monthHistogram(dates)],
    [
      ['2026-10', 2],
      ['2026-11', 1],
    ],
  );
  assert.deepEqual(
    [...monthHistogram(dates, 20)],
    [
      ['2026-10', 1],
      ['2026-11', 2],
    ],
  );
});
