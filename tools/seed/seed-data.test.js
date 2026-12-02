// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SAMPLE_DIR,
  datasetChoice,
  fullVersions,
  resolveDataset,
  readTable,
  VERSION_PATTERN,
  invalidFiles,
  readNdjson,
  safeRelative,
  sha256Of,
  toNdjson,
} = require('./seed-data');
const { checkDataset, parseArgs, recentTimestamps, staffToken, STAFF_EMAIL, STAFF_ID } = require('./seed-data-export');

test('datasetChoice: phải ghi rõ --sample hoặc --full; --version là bộ đầy đủ đúng phiên bản đó', () => {
  assert.deepEqual(datasetChoice(['--sample']), { kind: 'sample', version: null });
  assert.deepEqual(datasetChoice(['--full', '--overwrite']), { kind: 'full', version: null });
  assert.deepEqual(datasetChoice(['--version', 'v2026.12.02.1']), { kind: 'full', version: 'v2026.12.02.1' });
  assert.throws(() => datasetChoice([]), /--sample.*--full/);
  assert.throws(() => datasetChoice(['--overwrite']), /--sample.*--full/);
  assert.throws(() => datasetChoice(['--sample', '--full']), /Chỉ chọn một/);
  assert.throws(() => datasetChoice(['--sample', '--version', 'v2026.12.02']), /--full/);
  assert.throws(() => datasetChoice(['--version', 'latest']), /không hợp lệ/);
});

test('resolveDataset: --full lấy bản mới nhất (so theo số), không có thì báo lỗi chứ không chuyển sang bộ thử', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-full-'));
  const saved = process.env.SEED_DATA_DIR;
  process.env.SEED_DATA_DIR = root;
  try {
    assert.deepEqual(resolveDataset({ kind: 'sample' }), { dir: SAMPLE_DIR, sample: true });
    assert.throws(() => resolveDataset({ kind: 'full' }), /chưa có bộ dữ liệu đầy đủ.*--sample/);
    for (const version of ['v2026.01.02', 'v2026.01.10', 'v2026.01.02.1', 'khong-phai-phien-ban']) {
      fs.mkdirSync(path.join(root, version));
      fs.writeFileSync(path.join(root, version, 'manifest.json'), '{}');
    }
    assert.deepEqual(fullVersions(root), ['v2026.01.02', 'v2026.01.02.1', 'v2026.01.10']);
    assert.deepEqual(resolveDataset({ kind: 'full' }), { dir: path.join(root, 'v2026.01.10'), sample: false });
    assert.equal(resolveDataset({ kind: 'full', version: 'v2026.01.02' }).dir, path.join(root, 'v2026.01.02'));
  } finally {
    if (saved === undefined) delete process.env.SEED_DATA_DIR;
    else process.env.SEED_DATA_DIR = saved;
  }
  assert.match('v2026.12.02.1', VERSION_PATTERN);
});

test('bộ dữ liệu thử trong git: đủ tệp, khớp sha256, đơn chỉ trỏ tới sản phẩm và khách có thật', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLE_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sample, true);
  assert.deepEqual(invalidFiles(SAMPLE_DIR, manifest), []);
  const dataset = { dir: SAMPLE_DIR, manifest };
  const products = new Set(readTable(dataset, 'shop/products').map((row) => row.code));
  const customers = new Set(readTable(dataset, 'shop/customers').map((row) => row.customer_code));
  for (const order of readTable(dataset, 'shop/orders')) {
    assert.ok(customers.has(order.customer_code), order.order_code);
    for (const item of order.items) assert.ok(products.has(item.product_code), order.order_code);
    assert.equal(order.total_amount, order.subtotal + order.shipping_fee - order.voucher_discount);
  }
  // Script sinh và bản trong git phải khớp (sửa script mà quên chạy lại thì báo).
  const { buildSample } = require('./sample-data-build');
  for (const [file, rows] of Object.entries(buildSample().shop))
    assert.equal(sha256Of(toNdjson(file, rows)), manifest.files.find((entry) => entry.path === file).sha256, file);
  assert.match('v2026.12.02.1', VERSION_PATTERN);
  assert.equal(VERSION_PATTERN.test('latest'), false);
});

test('safeRelative: chỉ nhận đường dẫn nằm trong thư mục phiên bản', () => {
  assert.equal(safeRelative('content/category-icons/son-moi.png'), 'content/category-icons/son-moi.png');
  for (const bad of ['../x', '/etc/passwd', 'a/../../b', 'a\\b', ''])
    assert.throws(() => safeRelative(bad), /không hợp lệ/);
});

test('toNdjson / readNdjson: mỗi dòng một bản ghi, gzip theo đuôi .gz, đọc lại đúng; invalidFiles bắt tệp hỏng', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-data-'));
  try {
    const rows = [
      { code: 'SP000001', name: 'Kem A' },
      { code: 'SP000002', name: 'Sữa B' },
    ];
    const files = [];
    for (const file of ['shop/a.ndjson', 'shop/b.ndjson.gz']) {
      const buffer = toNdjson(file, rows);
      fs.mkdirSync(path.join(dir, 'shop'), { recursive: true });
      fs.writeFileSync(path.join(dir, file), buffer);
      files.push({ path: file, sha256: sha256Of(buffer) });
      assert.deepEqual(readNdjson(dir, file), rows);
    }
    assert.equal(toNdjson('x.ndjson', rows).toString().split('\n').length, 3);
    // gzip không ghi thời điểm: xuất hai lần ra cùng sha256.
    assert.equal(sha256Of(toNdjson('b.ndjson.gz', rows)), files[1].sha256);
    assert.deepEqual(invalidFiles(dir, { files }), []);
    fs.writeFileSync(path.join(dir, 'shop/a.ndjson'), 'hong');
    assert.deepEqual(invalidFiles(dir, { files: [...files, { path: 'shop/c.ndjson', sha256: 'x' }] }), [
      'shop/a.ndjson',
      'shop/c.ndjson',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgs của lệnh xuất: cần --version đúng dạng', () => {
  assert.deepEqual(parseArgs(['--version', 'v2026.12.02', '--force']), {
    version: 'v2026.12.02',
    force: true,
  });
  assert.throws(() => parseArgs(['--version', 'v2026.12.02', '--upload']), /không hợp lệ/);
  assert.throws(() => parseArgs([]), /--version/);
  assert.throws(() => parseArgs(['--version', '2026-12-02']), /--version/);
  assert.throws(() => parseArgs(['--version', 'v2026.12.02', '--apply']), /không hợp lệ/);
});

test('staffToken: id và email nhân viên thành ký hiệu, giá trị khác giữ nguyên', () => {
  const token = staffToken([{ id: 3, email: 'Staff@Example.test' }]);
  assert.equal(token('3'), STAFF_ID);
  assert.equal(token('staff@example.test'), STAFF_EMAIL);
  assert.equal(token('KH0001'), 'KH0001');
  assert.equal(token(null), null);
});

const dataset = (overrides = {}) => ({
  catalog: { products: [{ code: 'SP000001' }] },
  customers: [{ customer_code: 'KH0001', created_at: '2025-01-01 00:00:00+00' }],
  orders: [
    {
      order_code: 'DH000001',
      created_at: '2025-10-06 05:00:00+00',
      history: [{ changed_by: STAFF_ID, created_at: '2025-10-06 05:00:00+00' }],
      payments: [{ bank_transfers: [{ raw: { transactionDate: '2099-01-01 00:00:00' } }] }],
    },
  ],
  chatbot: {
    products: [{ product_id: 'SP000001' }],
    customers: [{ customer_id: 'KH0001' }],
    orders: [{ order_id: 'DH000001' }],
  },
  ...overrides,
});

test('checkDataset: mã khớp giữa cửa hàng và chatbot, người ghi lịch sử hợp lệ, không có mốc trong 26 giờ gần đây', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  checkDataset(dataset(), now);
  assert.throws(
    () => checkDataset(dataset({ chatbot: { ...dataset().chatbot, products: [] } }), now),
    /Sản phẩm: lệch mã/,
  );
  const stranger = dataset();
  stranger.orders[0].history[0].changed_by = '3';
  assert.throws(() => checkDataset(stranger, now), /người ghi lạ/);
  const recent = dataset();
  recent.orders[0].updated_at = '2026-12-02 01:00:00.5+00';
  assert.throws(() => checkDataset(recent, now), /26 giờ/);
  assert.deepEqual(
    recentTimestamps({ a: '2026-12-01 10:00:00+00', raw: { b: '2099-01-01 00:00:00' } }, now - 3600e3),
    [],
  );
});
