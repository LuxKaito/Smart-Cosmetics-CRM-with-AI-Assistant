// Chạy: node --test tools/dev/cleanup-test-data.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArgs, refusalReason } from './cleanup-test-data.mjs';

test('parseArgs: không tham số / --apply là chế độ mọi tài khoản thử', () => {
  assert.deepEqual(parseArgs([]), { email: null, apply: false });
  assert.deepEqual(parseArgs(['--apply']), { email: null, apply: true });
});

test('parseArgs: --email không kèm --confirm chỉ chạy thử; email đổi về chữ thường', () => {
  assert.deepEqual(parseArgs(['--email', 'Ten+Khach@Gmail.com']), { email: 'ten+khach@gmail.com', apply: false });
  assert.deepEqual(parseArgs(['--email=a@example.test', '--confirm']), { email: 'a@example.test', apply: true });
  assert.deepEqual(parseArgs(['--confirm', '--email', 'a@example.test']), { email: 'a@example.test', apply: true });
});

test('parseArgs: --apply với --email, --confirm thiếu --email, thiếu địa chỉ, tham số lạ thì ném lỗi', () => {
  assert.throws(() => parseArgs(['--email', 'a@example.test', '--apply']), /--confirm, không dùng --apply/);
  assert.throws(() => parseArgs(['--confirm']), /chỉ đi kèm --email/);
  assert.throws(() => parseArgs(['--email']), /Thiếu địa chỉ/);
  assert.throws(() => parseArgs(['--email', '--confirm']), /Thiếu địa chỉ/);
  assert.throws(() => parseArgs(['--email', 'khong-phai-email']), /Email không hợp lệ/);
  assert.throws(() => parseArgs(['--force']), /Tham số không hợp lệ/);
});

test('refusalReason: từ chối ADMIN/STAFF, khách mẫu KH0001–KH0400, mã có trong file khách mẫu', () => {
  assert.match(refusalReason({ roles: ['ADMIN'], customerCode: null }), /role ADMIN/);
  assert.match(refusalReason({ roles: ['CUSTOMER', 'STAFF'], customerCode: 'KH0500' }), /role STAFF/);
  assert.match(refusalReason({ roles: ['CUSTOMER'], customerCode: 'KH0001' }), /khách mẫu/);
  assert.match(refusalReason({ roles: ['CUSTOMER'], customerCode: 'KH0400' }), /khách mẫu/);
  assert.match(refusalReason({ roles: ['CUSTOMER'], customerCode: 'KH0450' }, new Set(['KH0450'])), /file khách mẫu/);
});

test('refusalReason: khách đăng ký sau khách mẫu (mã > KH0400, kể cả 5 chữ số) hoặc chưa có mã thì được xoá', () => {
  assert.equal(refusalReason({ roles: ['CUSTOMER'], customerCode: 'KH0401' }), null);
  assert.equal(refusalReason({ roles: ['CUSTOMER'], customerCode: 'KH10000' }), null);
  assert.equal(refusalReason({ roles: ['CUSTOMER'], customerCode: null }), null);
  assert.equal(refusalReason({ roles: [], customerCode: 'KH0468' }), null);
});
