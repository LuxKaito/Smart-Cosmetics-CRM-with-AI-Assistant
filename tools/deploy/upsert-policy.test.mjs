// Chạy: node --test tools/deploy/upsert-policy.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { buildPolicyRow, parseArgs } from './upsert-policy.mjs';

const seed = createRequire(import.meta.url)('../seed/catalog-content.js');

test('parseArgs: slug, file, --dry-run ở vị trí bất kỳ', () => {
  assert.deepEqual(parseArgs(['chinh-sach-bao-mat', 'a.md']), {
    slug: 'chinh-sach-bao-mat',
    file: 'a.md',
    dryRun: false,
  });
  assert.equal(parseArgs(['--dry-run', 'chinh-sach-bao-mat', 'a.md']).dryRun, true);
});

test('parseArgs: thiếu / thừa tham số, tuỳ chọn lạ, slug sai dạng thì ném lỗi', () => {
  assert.throws(() => parseArgs([]), /Dùng:/);
  assert.throws(() => parseArgs(['chinh-sach-bao-mat']), /Dùng:/);
  assert.throws(() => parseArgs(['a', 'b.md', 'c']), /Dùng:/);
  assert.throws(() => parseArgs(['a', 'b.md', '--force']), /Tuỳ chọn không hợp lệ/);
  assert.throws(() => parseArgs(['Chính-Sách', 'b.md']), /Slug không hợp lệ/);
  assert.throws(() => parseArgs(['a.md', 'chinh-sach-bao-mat']), /Slug không hợp lệ/);
});

test('buildPolicyRow: dòng POLICY theo slug truyền vào, cùng cột với seed', () => {
  assert.deepEqual(buildPolicyRow(seed, 'chinh-sach-bao-mat', '# Bảo mật\n\n## 1. Phạm vi\n\nÁp dụng.\n'), {
    type: 'POLICY',
    title: 'Bảo mật',
    slug: 'chinh-sach-bao-mat',
    excerpt: 'Áp dụng.',
    content: '<h2>1. Phạm vi</h2>\n<p>Áp dụng.</p>',
    contentFormat: 'HTML',
  });
});

test('buildPolicyRow: thiếu dòng # thì lấy tiêu đề trong POLICIES; slug lạ thiếu tiêu đề hoặc file rỗng thì ném lỗi', () => {
  assert.equal(buildPolicyRow(seed, 'chinh-sach-bao-mat', '## 1\n\nA.').title, 'Chính sách bảo mật');
  assert.equal(buildPolicyRow(seed, 'chinh-sach-van-chuyen', '# Vận chuyển\n\nA.').slug, 'chinh-sach-van-chuyen');
  assert.throws(() => buildPolicyRow(seed, 'chinh-sach-van-chuyen', '## 1\n\nA.'), /thiếu dòng tiêu đề/);
  assert.throws(() => buildPolicyRow(seed, 'chinh-sach-bao-mat', '  \n'), /không có nội dung/);
});
