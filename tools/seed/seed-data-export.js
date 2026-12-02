/**
 * Xuất bộ dữ liệu ĐẦY ĐỦ phiên bản mới từ database trên máy (catalog_db, order_db, user_access_db và database của chatbot)
 * vào `data/seed-data/<phiên bản>/` (thư mục `data/` bị gitignore: dữ liệu có nội dung crawl, không đưa lên git).
 *
 *   npx nx run catalog:seed-data-export -- --version vYYYY.MM.DD            xuất vào data/seed-data/<phiên bản>/
 *   thêm --force để xuất lại khi thư mục đã có
 *
 * Quy trình khi đổi dữ liệu: sửa dữ liệu trên máy (qua trang quản trị hoặc script) -> xuất phiên bản mới (các lệnh nạp
 * của backend và chatbot tự dùng phiên bản mới nhất trong data/seed-data/) -> xoá thư mục phiên bản cũ.
 * Bộ dữ liệu thử có trong git (tools/seed/sample-data/) là chuyện khác: sinh bằng `npx nx run catalog:sample-data`.
 * Tệp crawl gốc (bài viết, ảnh) không nằm trong bộ dữ liệu: để ở data/crawl/.
 *
 * Chỉ xuất dữ liệu mẫu: 2.288 sản phẩm (mã SP), khách mẫu KH0001–KH0400 (không có quản trị viên, nhân viên, khách demo
 * hay khách thử, không có mật khẩu), đơn mẫu DH000001–DH001429. Nội dung quản lý bằng trang quản trị (banner, bài viết,
 * Cài đặt, flash sale, danh mục nổi bật) có lệnh nạp riêng, không nằm ở đây. Id và email của nhân viên trong lịch sử đơn
 * được thay bằng {{STAFF_ID}} / {{STAFF_EMAIL}}; order:seed thay lại bằng nhân viên đầu tiên của database đích.
 * Mọi mốc thời gian của đơn và khách phải cũ hơn 26 giờ (ngoài cửa sổ phát lại sự kiện ban đêm), không thì dừng.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  VERSION_PATTERN,
  fullRoot,
  invalidFiles,
  loadEnv,
  readManifest,
  sha256Of,
  toNdjson,
  writeAtomic,
} = require('./seed-data');

const SEED_PRODUCTS = 2288;
const SEED_CUSTOMERS = 400;
const SEED_ORDERS = 1429;
const REPLAY_SAFE_MS = 26 * 60 * 60 * 1000;
const STAFF_ID = '{{STAFF_ID}}';
const STAFF_EMAIL = '{{STAFF_EMAIL}}';

const SCHEMA_NOTE = [
  'shop/*: dữ liệu mẫu của backend, mỗi dòng NDJSON một bản ghi, tham chiếu nhau bằng khoá nghiệp vụ (mã SP, slug danh mục,',
  'tên thương hiệu, mã KH, mã DH); `id` chỉ dùng khi bảng đích còn trống. products có sẵn skin_types (tên) và images;',
  'product_variants theo thứ tự id (thứ tự này quyết định biến thể làm nguồn giá). orders có items, payments (kèm',
  'bank_transfers), history. {{STAFF_ID}} / {{STAFF_EMAIL}} = nhân viên (role STAFF) đầu tiên của database đích.',
  'Không có voucher (đơn chỉ ghi voucher_code, voucher_discount) và địa chỉ giao hàng của khách (bảng trống).',
  'chatbot/*: bảng products, product_variants, customers, orders (kèm items) của chatbot cho đúng các mã trên.',
].join(' ');

// ---------- đọc database ----------

const connect = async (prefix) => {
  const { Client, types } = require('pg');
  // Giữ nguyên chuỗi thời gian và ngày của PostgreSQL (đủ micro giây, không lệch múi giờ); bigint đủ nhỏ để thành số.
  types.setTypeParser(1184, (value) => value);
  types.setTypeParser(1114, (value) => value);
  types.setTypeParser(1082, (value) => value);
  types.setTypeParser(20, (value) => Number(value));
  const required = (name) => {
    const value = process.env[`${prefix}_DB_${name}`];
    if (!value) throw new Error(`Thiếu biến môi trường ${prefix}_DB_${name}`);
    return value;
  };
  const client = new Client({
    host: process.env[`${prefix}_DB_HOST`] || 'localhost',
    port: Number(process.env[`${prefix}_DB_PORT`]) || 5432,
    database: required('NAME'),
    user: required('USERNAME'),
    password: required('PASSWORD'),
  });
  await client.connect();
  await client.query(`SET TIME ZONE 'UTC'`);
  return client;
};

const num = (value) => (value === null || value === undefined ? value : Number(value));

const ORDER_CODES = `order_code ~ '^DH[0-9]{6}$' AND substring(order_code from 3)::int BETWEEN 1 AND ${SEED_ORDERS}`;
const customerFilter = (column) =>
  `${column} ~ '^KH[0-9]{4}$' AND substring(${column} from 3)::int BETWEEN 1 AND ${SEED_CUSTOMERS}`;

const exportCatalog = async (db) => {
  const skinTypes = (await db.query(`SELECT id, name FROM skin_types ORDER BY id`)).rows;
  const brands = (await db.query(`SELECT id, name, slug, origin_country, logo_url FROM brands ORDER BY id`)).rows;
  const categories = (
    await db.query(
      `SELECT c.id, p.slug AS parent, c.name, c.slug, c.level, c.sort_order, c.is_active
         FROM categories c LEFT JOIN categories p ON p.id = c.parent_id ORDER BY c.id`,
    )
  ).rows;
  const products = (
    await db.query(
      `SELECT p.id, p.code, p.name, p.name_en, p.slug, p.sku, b.name AS brand, c.slug AS category, p.sale_price,
              p.original_price, p.stock_quantity, p.sold_count, p.rating_avg, p.review_count, p.imported_sold_count,
              p.imported_rating_avg, p.imported_review_count, p.volume, p.origin, p.benefits, p.short_description,
              p.description, p.description_html, p.ingredients, p.usage_instructions, p.is_active, p.variant_label,
              p.created_at,
              coalesce((SELECT json_agg(s.name ORDER BY s.id) FROM product_skin_types ps
                          JOIN skin_types s ON s.id = ps.skin_type_id WHERE ps.product_id = p.id), '[]') AS skin_types,
              coalesce((SELECT json_agg(json_build_object('url', i.url, 'public_id', i.public_id,
                                 'sort_order', i.sort_order, 'is_primary', i.is_primary) ORDER BY i.sort_order, i.id)
                          FROM product_images i WHERE i.product_id = p.id), '[]') AS images
         FROM products p LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN categories c ON c.id = p.category_id
        ORDER BY p.code`,
    )
  ).rows.map((row) => ({
    ...row,
    rating_avg: num(row.rating_avg),
    imported_rating_avg: num(row.imported_rating_avg),
  }));
  const variants = (
    await db.query(
      `SELECT v.id, p.code AS product, v.title, v.sku, v.sale_price, v.original_price, v.stock_quantity, v.image_url,
              v.is_sellable
         FROM product_variants v JOIN products p ON p.id = v.product_id ORDER BY v.id`,
    )
  ).rows;

  const codes = products.map((row) => row.code);
  const expected = Array.from({ length: SEED_PRODUCTS }, (_, i) => `SP${String(i + 1).padStart(6, '0')}`);
  if (codes.join() !== expected.join())
    throw new Error(`catalog_db phải có đúng ${SEED_PRODUCTS} sản phẩm SP000001…, đang có ${codes.length}`);
  // Hàng đang giữ cho đơn chưa xong đã bị trừ khỏi tồn kho biến thể: xuất lúc này thì bộ dữ liệu thiếu đúng số đó mãi mãi.
  const reserved = (
    await db.query(`SELECT code, reserved_quantity FROM products WHERE reserved_quantity <> 0 ORDER BY code`)
  ).rows;
  if (reserved.length)
    throw new Error(
      `Còn hàng đang giữ cho đơn chưa xong (${reserved.map((row) => `${row.code}: ${row.reserved_quantity}`).join(', ')}): ` +
        'xử lý xong hoặc huỷ các đơn đó (đơn thử: npm run data:cleanup-test) rồi xuất lại.',
    );
  return { skinTypes, brands, categories, products, variants };
};

const exportCustomers = async (db) => {
  const rows = (
    await db.query(
      `SELECT u.customer_code, u.email, u.name, u.phone, u.avatar_url, u.is_blocked, u.email_verified, u.created_at,
              coalesce((SELECT json_agg(json_build_object('label', a.label, 'full_name', a.full_name, 'phone', a.phone,
                                 'province', a.province, 'district', a.district, 'ward', a.ward,
                                 'address_line', a.address_line, 'is_default', a.is_default) ORDER BY a.id)
                          FROM shipping_addresses a WHERE a.user_id = u.id), '[]') AS addresses
         FROM users u
        WHERE ${customerFilter('u.customer_code')}
          AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                       WHERE ur.user_id = u.id AND r.name = 'CUSTOMER')
          AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                           WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')
        ORDER BY u.customer_code`,
    )
  ).rows;
  if (rows.length !== SEED_CUSTOMERS) throw new Error(`Cần ${SEED_CUSTOMERS} khách mẫu, đọc được ${rows.length}`);
  const staff = (
    await db.query(
      `SELECT u.id, u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'STAFF' ORDER BY u.id`,
    )
  ).rows;
  return { customers: rows, staff };
};

/** Thay id / email của nhân viên bằng ký hiệu; giá trị khác giữ nguyên. */
const staffToken = (staff) => {
  const ids = new Set(staff.map((row) => String(row.id)));
  const emails = new Set(staff.map((row) => String(row.email).toLowerCase()));
  return (value) => {
    if (value === null || value === undefined) return value;
    if (ids.has(String(value))) return STAFF_ID;
    if (emails.has(String(value).toLowerCase())) return STAFF_EMAIL;
    return value;
  };
};

const exportOrders = async (db, staff) => {
  const token = staffToken(staff);
  const orders = (
    await db.query(
      `SELECT order_code, customer_code, customer_name, customer_email, subtotal, item_discount, voucher_discount,
              voucher_code, shipping_fee, total_amount, payment_method, payment_status, payment_failure_reason,
              order_status, note, ship_full_name, ship_phone, ship_province, ship_district, ship_ward, ship_address_line,
              handled_by, invoice_file_url, invoice_public_id, refund_required, paid_at, cancelled_at, cancel_reason,
              refunded_at, refunded_by, refund_reference, refund_note, created_at, updated_at, id AS _id
         FROM orders WHERE ${ORDER_CODES} ORDER BY order_code`,
    )
  ).rows;
  if (orders.length !== SEED_ORDERS) throw new Error(`Cần ${SEED_ORDERS} đơn mẫu, đọc được ${orders.length}`);
  const ids = orders.map((row) => row._id);
  const group = (rows) => {
    const map = new Map();
    for (const { order_id: orderId, ...rest } of rows) map.set(orderId, [...(map.get(orderId) ?? []), rest]);
    return map;
  };
  const items = group(
    (
      await db.query(
        `SELECT order_id, product_code, name_snapshot, image_snapshot, quantity, unit_price, original_unit_price,
                line_total, flash_sale_item_id, variant_id, variant_title, variant_label, created_at, updated_at
           FROM order_items WHERE order_id = ANY($1::bigint[]) ORDER BY id`,
        [ids],
      )
    ).rows,
  );
  const history = group(
    (
      await db.query(
        `SELECT order_id, status, changed_by, reason, created_at, updated_at
           FROM order_status_history WHERE order_id = ANY($1::bigint[]) ORDER BY id`,
        [ids],
      )
    ).rows,
  );
  const transfers = new Map();
  for (const row of (
    await db.query(
      `SELECT payment_id, sepay_id, gateway, account_number, content, code, transfer_type, transfer_amount,
              reference_code, transaction_date, status, issue, excess_amount, resolved_by, resolved_note, resolved_at,
              raw, created_at, updated_at
         FROM bank_transfers WHERE payment_id IN (SELECT id FROM payments WHERE order_id = ANY($1::bigint[]))
        ORDER BY id`,
      [ids],
    )
  ).rows) {
    const { payment_id: paymentId, ...rest } = row;
    transfers.set(paymentId, [...(transfers.get(paymentId) ?? []), { ...rest, resolved_by: token(rest.resolved_by) }]);
  }
  const payments = group(
    (
      await db.query(
        `SELECT order_id, id AS _id, method, amount, paid_amount, status, transfer_content, qr_url, due_at, paid_at,
                created_at, updated_at
           FROM payments WHERE order_id = ANY($1::bigint[]) ORDER BY id`,
        [ids],
      )
    ).rows,
  );

  return orders.map(({ _id: id, ...order }) => ({
    ...order,
    handled_by: token(order.handled_by),
    refunded_by: token(order.refunded_by),
    // Dòng hàng không đổi sau khi đặt; updated_at trên máy có thể lệch (bù ảnh ghi now() rồi bị dời ngày cùng đơn).
    items: (items.get(id) ?? []).map((item) => ({ ...item, updated_at: item.created_at })),
    payments: (payments.get(id) ?? []).map(({ _id: paymentId, ...payment }) => ({
      ...payment,
      bank_transfers: transfers.get(paymentId) ?? [],
    })),
    history: (history.get(id) ?? []).map((row) => ({ ...row, changed_by: token(row.changed_by) })),
  }));
};

const CHATBOT_PRODUCT_COLS = [
  'product_id',
  'product_name_vn',
  'product_name_en',
  'brand',
  'origin',
  'category_group',
  'category',
  'category_level_1',
  'category_level_2',
  'category_level_3',
  'category_level_4',
  'skin_type',
  'main_ingredients',
  'benefits',
  'highlights',
  'volume',
  'original_price',
  'sale_price',
  'rating',
  'review_count',
  'qa_count',
  'usage_instructions',
  'description',
  'full_ingredients',
  'contains',
  'image_url',
  'stock_quantity',
  'is_active',
  'sold_count',
  'variant_names',
  'product_url',
  'image_urls',
  'discontinued_at',
];
const CHATBOT_VARIANT_COLS = [
  'variant_id',
  'product_id',
  'variant_title',
  'option1',
  'option2',
  'option3',
  'sale_price',
  'original_price',
  'available',
  'inventory_quantity',
  'barcode',
  'sku',
  'image_url',
  'image_is_fallback',
  'variant_url',
];
const CHATBOT_CUSTOMER_COLS = [
  'customer_id',
  'full_name',
  'gender',
  'date_of_birth',
  'phone',
  'email',
  'address',
  'city',
  'joined_at',
  'membership_tier',
  'total_spent',
  'order_count',
  'last_order_date',
];
const CHATBOT_ORDER_COLS = [
  'order_id',
  'customer_id',
  'order_date',
  'status',
  'channel',
  'payment_method',
  'payment_status',
  'refund_required',
  'shipping_address',
  'item_count',
  'subtotal',
  'voucher_code',
  'discount',
  'shipping_fee',
  'total',
];

const exportChatbot = async (db) => {
  const products = (
    await db.query(`SELECT ${CHATBOT_PRODUCT_COLS.join(', ')} FROM products ORDER BY product_id`)
  ).rows.map((row) => ({ ...row, rating: num(row.rating) }));
  const variants = (
    await db.query(`SELECT ${CHATBOT_VARIANT_COLS.join(', ')} FROM product_variants ORDER BY variant_id`)
  ).rows;
  const customers = (
    await db.query(
      `SELECT ${CHATBOT_CUSTOMER_COLS.join(', ')} FROM customers WHERE ${customerFilter('customer_id')}
        ORDER BY customer_id`,
    )
  ).rows;
  const items = new Map();
  for (const { order_id: orderId, ...item } of (
    await db.query(
      `SELECT order_id, product_id, product_name, quantity, unit_price, line_total FROM order_items
        WHERE ${ORDER_CODES.replaceAll('order_code', 'order_id')} ORDER BY order_id, id`,
    )
  ).rows) {
    items.set(orderId, [...(items.get(orderId) ?? []), item]);
  }
  const orders = (
    await db.query(
      `SELECT ${CHATBOT_ORDER_COLS.join(', ')} FROM orders WHERE ${ORDER_CODES.replaceAll('order_code', 'order_id')}
        ORDER BY order_id`,
    )
  ).rows.map((row) => ({ ...row, items: items.get(row.order_id) ?? [] }));
  return { products, variants, customers, orders };
};

// ---------- kiểm tra ----------

/** Mốc thời gian (chuỗi PostgreSQL) mới hơn `cutoff` trong một bản ghi, kể cả mảng con. */
const recentTimestamps = (value, cutoff, trail = '') => {
  if (Array.isArray(value)) return value.flatMap((item, index) => recentTimestamps(item, cutoff, `${trail}[${index}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      key === 'raw' ? [] : recentTimestamps(item, cutoff, trail ? `${trail}.${key}` : key),
    );
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    const time = new Date(value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')).getTime();
    if (time > cutoff) return [`${trail}=${value}`];
  }
  return [];
};

const sameSet = (label, left, right) => {
  const a = new Set(left);
  const b = new Set(right);
  const missing = [...a].filter((code) => !b.has(code));
  const extra = [...b].filter((code) => !a.has(code));
  if (missing.length || extra.length)
    throw new Error(
      `${label}: lệch mã giữa cửa hàng và chatbot (thiếu ${missing.slice(0, 5).join(', ') || '-'}; ` +
        `thừa ${extra.slice(0, 5).join(', ') || '-'})`,
    );
};

const checkDataset = ({ catalog, customers, orders, chatbot }, now = Date.now()) => {
  sameSet(
    'Sản phẩm',
    catalog.products.map((row) => row.code),
    chatbot.products.map((row) => row.product_id),
  );
  sameSet(
    'Khách',
    customers.map((row) => row.customer_code),
    chatbot.customers.map((row) => row.customer_id),
  );
  sameSet(
    'Đơn',
    orders.map((row) => row.order_code),
    chatbot.orders.map((row) => row.order_id),
  );
  const allowed = /^(SYSTEM|KH\d{4,}|\{\{STAFF_ID\}\})$/;
  const actors = new Set(orders.flatMap((order) => order.history.map((row) => row.changed_by)));
  const unknown = [...actors].filter((actor) => !allowed.test(String(actor)));
  if (unknown.length) throw new Error(`Lịch sử đơn có người ghi lạ (không phải SYSTEM, KH…, nhân viên): ${unknown}`);
  const cutoff = now - REPLAY_SAFE_MS;
  const recent = [
    ...orders.flatMap((order) => recentTimestamps(order, cutoff, order.order_code)),
    ...customers.flatMap((row) => recentTimestamps({ created_at: row.created_at }, cutoff, row.customer_code)),
  ];
  if (recent.length)
    throw new Error(
      `${recent.length} mốc thời gian nằm trong 26 giờ gần đây (vd. ${recent.slice(0, 3).join('; ')}): dời ngày ` +
        'đơn về trước (tools/seed/order-dates-shift.js) hoặc chờ rồi xuất lại.',
    );
};

// ---------- ghi tệp ----------

const parseArgs = (argv) => {
  const args = { version: null, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version') args.version = argv[++i];
    else if (arg.startsWith('--version=')) args.version = arg.slice('--version='.length);
    else if (arg === '--force') args.force = true;
    else throw new Error(`Tham số không hợp lệ: ${arg}`);
  }
  if (!args.version || !VERSION_PATTERN.test(args.version))
    throw new Error('Cần --version vYYYY.MM.DD (vd. --version v2026.12.02)');
  return args;
};

const exportVersion = async (version, dir) => {
  const catalogDb = await connect('CATALOG');
  const orderDb = await connect('ORDER');
  const userDb = await connect('USER_ACCESS');
  const chatbotDb = await connect('CHATBOT');
  let data;
  try {
    const catalog = await exportCatalog(catalogDb);
    const { customers, staff } = await exportCustomers(userDb);
    const orders = await exportOrders(orderDb, staff);
    const chatbot = await exportChatbot(chatbotDb);
    data = { catalog, customers, orders, chatbot };
  } finally {
    await Promise.all([catalogDb, orderDb, userDb, chatbotDb].map((client) => client.end()));
  }
  checkDataset(data);

  fs.rmSync(dir, { recursive: true, force: true });
  const files = [];
  const writeRows = (file, rows) => {
    const buffer = toNdjson(file, rows);
    writeAtomic(path.join(dir, file), buffer);
    files.push({ path: file, bytes: buffer.length, sha256: sha256Of(buffer), rows: rows.length });
  };
  writeRows('shop/skin_types.ndjson', data.catalog.skinTypes);
  writeRows('shop/brands.ndjson', data.catalog.brands);
  writeRows('shop/categories.ndjson', data.catalog.categories);
  writeRows('shop/products.ndjson.gz', data.catalog.products);
  writeRows('shop/product_variants.ndjson.gz', data.catalog.variants);
  writeRows('shop/customers.ndjson.gz', data.customers);
  writeRows('shop/orders.ndjson.gz', data.orders);
  writeRows('chatbot/products.ndjson.gz', data.chatbot.products);
  writeRows('chatbot/product_variants.ndjson.gz', data.chatbot.variants);
  writeRows('chatbot/customers.ndjson.gz', data.chatbot.customers);
  writeRows('chatbot/orders.ndjson.gz', data.chatbot.orders);

  const manifest = {
    version,
    createdAt: new Date().toISOString(),
    counts: {
      products: data.catalog.products.length,
      product_variants: data.catalog.variants.length,
      product_images: data.catalog.products.reduce((sum, row) => sum + row.images.length, 0),
      categories: data.catalog.categories.length,
      brands: data.catalog.brands.length,
      skin_types: data.catalog.skinTypes.length,
      customers: data.customers.length,
      orders: data.orders.length,
      order_items: data.orders.reduce((sum, row) => sum + row.items.length, 0),
      payments: data.orders.reduce((sum, row) => sum + row.payments.length, 0),
      bank_transfers: data.orders.reduce(
        (sum, row) => sum + row.payments.reduce((total, payment) => total + payment.bank_transfers.length, 0),
        0,
      ),
      order_status_history: data.orders.reduce((sum, row) => sum + row.history.length, 0),
      chatbot_products: data.chatbot.products.length,
      chatbot_product_variants: data.chatbot.variants.length,
      chatbot_customers: data.chatbot.customers.length,
      chatbot_orders: data.chatbot.orders.length,
      chatbot_order_items: data.chatbot.orders.reduce((sum, row) => sum + row.items.length, 0),
    },
    schemaNote: SCHEMA_NOTE,
    files,
  };
  writeAtomic(path.join(dir, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  return manifest;
};

const main = async () => {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const dir = path.join(fullRoot(), args.version);
  let manifest = readManifest(dir);
  if (manifest && !args.force) {
    const bad = invalidFiles(dir, manifest);
    if (bad.length) throw new Error(`${dir} có tệp hỏng (${bad.slice(0, 3).join(', ')}): chạy lại với --force`);
    console.log(`Đã có ${args.version} trên máy (${path.relative(ROOT, dir)}), không xuất lại (--force để xuất lại).`);
  } else {
    manifest = await exportVersion(args.version, dir);
    console.log(`Đã xuất ${args.version} vào ${path.relative(ROOT, dir)}:`);
  }
  for (const [name, count] of Object.entries(manifest.counts)) console.log(`  ${name}: ${count}`);
  const bytes = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
  console.log(`  ${manifest.files.length} tệp, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
};

if (require.main === module) {
  main().catch((error) => {
    // Chỉ in thông báo: đối tượng lỗi của pg có thể kèm giá trị tham số (dữ liệu cá nhân).
    console.error(`LỖI: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { checkDataset, parseArgs, recentTimestamps, staffToken, STAFF_EMAIL, STAFF_ID };
