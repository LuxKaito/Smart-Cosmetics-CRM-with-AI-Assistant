/**
 * Nạp dữ liệu ban đầu cho user_access_db và Keycloak:
 *   - vai trò, quyền và bảng role_permissions;
 *   - một quản trị viên (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD) và một nhân viên (SEED_STAFF_EMAIL / SEED_STAFF_PASSWORD);
 *   - khách mẫu của bộ dữ liệu (tools/seed/seed-data.js, bảng `shop/customers`: 400 khách ở bộ đầy đủ, vài khách ở bộ
 *     dữ liệu thử), GIỮ NGUYÊN mã KH… để cửa hàng và chatbot dùng chung mã khách; tài khoản Keycloak của họ có mật khẩu
 *     SEED_CUSTOMER_PASSWORD và email đã xác thực (bộ dữ liệu không chứa mật khẩu);
 *   - đẩy sequence customer_code_seq lên sau mã lớn nhất và không dưới KH0400 (dải KH0001–KH0400 dành cho khách mẫu),
 *     nên khách đăng ký mới nhận mã từ KH0401.
 *
 * Chạy:  npx nx run user-access:seed -- --sample | --full      (hoặc node tools/seed/users.js --sample)
 *
 * Yêu cầu: PostgreSQL và Keycloak đang chạy, realm đã được import, dịch vụ user-access đã khởi động ít nhất một lần
 * (để tạo bảng). Chạy lại nhiều lần không sinh dữ liệu trùng (khách đã có theo email thì cập nhật mã, họ tên, điện thoại).
 * created_at và updated_at của khách mới là ngày tham gia (tác vụ phát lại hằng đêm không coi họ là "vừa đổi"). Script
 * ghi thẳng vào database và Keycloak, KHÔNG phát sự kiện Kafka (chatbot nạp cùng bộ dữ liệu). Script không in mật khẩu
 * hay dữ liệu cá nhân của khách.
 */
const { Client } = require('pg');
const { datasetChoice, describe, ensureDataset, loadEnv, readTable } = require('./seed-data');

const CUSTOMER_CODE_SEQUENCE = 'customer_code_seq';
/** Dải mã KH0001–KH0400 dành cho khách mẫu (bộ dữ liệu thử hay đầy đủ): khách đăng ký mới luôn nhận mã sau dải này. */
const LAST_SEED_CUSTOMER = 400;
const KEYCLOAK_CONCURRENCY = 8;
const DB_CHUNK = 100;

// ---------- dữ liệu nền: phải khớp libs/constants/src/lib/enum/role.enum.ts (có test so hai bên) ----------

const STAFF_PERMISSIONS = [
  'order.get_all',
  'order.confirm',
  'order.reject',
  'order.update_status',
  'order.cancel',
  'customer.get_all',
  'customer.get_by_id',
  'appointment.get_all',
  'appointment.update_status',
  'appointment.manage',
];

const ROLE_PERMISSIONS = {
  ADMIN: [
    'product.create',
    'product.update',
    'product.delete',
    'voucher.get_all',
    'voucher.create',
    'voucher.update',
    'voucher.delete',
    'user.get_all',
    'user.create',
    'user.update',
    'user.block',
    'user.assign_role',
    'content.create',
    'content.update',
    'content.delete',
    'media.upload',
    'statistics.view',
    'payment.reconcile',
    'settings.manage',
    ...STAFF_PERMISSIONS,
  ],
  STAFF: STAFF_PERMISSIONS,
  CUSTOMER: ['order.create', 'order.get_own', 'order.cancel_own', 'review.create'],
};

const ROLE_DESCRIPTIONS = { ADMIN: 'Quản trị viên', STAFF: 'Nhân viên', CUSTOMER: 'Khách hàng' };

// ---------- hàm thuần ----------

const cleanText = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
  return text || null;
};

const CUSTOMER_CODE = /^KH(\d{4,})$/;

/** Số thứ tự trong mã khách hàng (KH0400 → 400); null nếu sai dạng. */
const customerCodeNumber = (code) => {
  const match = CUSTOMER_CODE.exec(String(code ?? ''));
  return match ? Number(match[1]) : null;
};

/** Thời điểm (chuỗi PostgreSQL hoặc ISO) -> Date; không đọc được thì null để database dùng thời điểm hiện tại. */
const toDate = (value) => {
  const text = cleanText(value);
  if (!text) return null;
  const date = new Date(text.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Một khách của bộ dữ liệu -> dữ liệu ghi vào bảng users. Ném lỗi (chỉ nêu mã KH) khi thiếu trường bắt buộc. */
const toSeedCustomer = (row) => {
  const customerCode = cleanText(row && row.customer_code);
  if (customerCodeNumber(customerCode) === null) throw new Error(`Mã khách hàng không hợp lệ: ${customerCode}`);
  const email = cleanText(row.email);
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error(`Khách ${customerCode} thiếu email hợp lệ`);
  const name = cleanText(row.name);
  if (!name) throw new Error(`Khách ${customerCode} thiếu họ tên`);
  const phone = cleanText(row.phone);
  return {
    customerCode,
    email: email.toLowerCase(),
    name: name.slice(0, 120),
    phone: phone ? phone.slice(0, 32) : null,
    createdAt: toDate(row.created_at),
    addresses: Array.isArray(row.addresses) ? row.addresses : [],
  };
};

/** Đổi cả file và kiểm trùng mã, trùng email (hai ràng buộc duy nhất của bảng users). */
const toSeedCustomers = (rows) => {
  if (!Array.isArray(rows)) throw new Error('Danh sách khách phải là một mảng');
  const customers = rows.map(toSeedCustomer);
  const codes = new Set();
  const emails = new Set();
  for (const customer of customers) {
    if (codes.has(customer.customerCode)) throw new Error(`Trùng mã khách hàng ${customer.customerCode}`);
    if (emails.has(customer.email)) throw new Error(`Khách ${customer.customerCode} trùng email với khách khác`);
    codes.add(customer.customerCode);
    emails.add(customer.email);
  }
  return customers;
};

/** Mã lớn nhất trong danh sách (0 nếu rỗng); sequence phải đứng sau số này. */
const maxCustomerCodeNumber = (customers) =>
  customers.reduce((max, customer) => Math.max(max, customerCodeNumber(customer.customerCode) ?? 0), 0);

const chunk = (items, size) => {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
};

/** Chạy `worker` trên từng phần tử với tối đa `limit` việc cùng lúc, giữ thứ tự kết quả. */
const mapWithConcurrency = async (items, limit, worker) => {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
};

// ---------- môi trường ----------

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
};

// ---------- Keycloak (Admin REST API bằng service account của client) ----------

class KeycloakAdmin {
  constructor() {
    this.host = (process.env.KEYCLOAK_HOST || 'http://localhost:8180').replace(/\/+$/, '');
    this.realm = process.env.KEYCLOAK_REALM || 'smart-cosmetics';
    this.clientId = process.env.KEYCLOAK_CLIENT_ID || 'cosmetics-bff';
    this.clientSecret = required('KEYCLOAK_CLIENT_SECRET');
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  async accessToken() {
    if (this.token && Date.now() < this.tokenExpiresAt) return this.token;
    const response = await fetch(`${this.host}/realms/${this.realm}/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
    if (!response.ok)
      throw new Error(
        `Không lấy được token của service account (HTTP ${response.status}). Kiểm tra realm đã import và KEYCLOAK_CLIENT_SECRET.`,
      );
    const body = await response.json();
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + (body.expires_in - 60) * 1000;
    return this.token;
  }

  async request(method, resource, body) {
    const response = await fetch(`${this.host}/admin/realms/${this.realm}${resource}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return response;
  }

  async findIdByEmail(email) {
    const response = await this.request('GET', `/users?exact=true&email=${encodeURIComponent(email)}`);
    if (!response.ok) throw new Error(`Keycloak tra người dùng lỗi (HTTP ${response.status})`);
    const users = await response.json();
    return users.length > 0 ? users[0].id : null;
  }

  /**
   * Bảo đảm có tài khoản với email này và trả id của nó.
   * @param resetExisting true: tài khoản đã có thì đặt lại mật khẩu và bật lại (dùng cho quản trị viên, nhân viên)
   * @returns {{ id: string, created: boolean }}
   */
  async ensureUser({ email, name, password }, resetExisting = false) {
    const response = await this.request('POST', '/users', {
      username: email,
      email,
      firstName: name,
      enabled: true,
      emailVerified: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
    });
    if (response.status === 201) {
      const id = (response.headers.get('location') || '').split('/').pop();
      if (!id) throw new Error('Keycloak không trả id của người dùng vừa tạo');
      return { id, created: true };
    }
    if (response.status !== 409) throw new Error(`Keycloak tạo người dùng lỗi (HTTP ${response.status})`);

    const id = await this.findIdByEmail(email);
    if (!id) throw new Error('Keycloak báo người dùng đã tồn tại nhưng không tra được theo email');
    if (resetExisting) {
      const reset = await this.request('PUT', `/users/${id}/reset-password`, {
        type: 'password',
        value: password,
        temporary: false,
      });
      if (!reset.ok) throw new Error(`Keycloak đặt lại mật khẩu lỗi (HTTP ${reset.status})`);
      const current = await (await this.request('GET', `/users/${id}`)).json();
      const update = await this.request('PUT', `/users/${id}`, {
        ...current,
        firstName: name,
        enabled: true,
        emailVerified: true,
      });
      if (!update.ok) throw new Error(`Keycloak cập nhật người dùng lỗi (HTTP ${update.status})`);
    }
    return { id, created: false };
  }
}

// ---------- database ----------

const seedRolesAndPermissions = async (db) => {
  const allPermissions = [...new Set(Object.values(ROLE_PERMISSIONS).flat())];
  await db.query(`INSERT INTO permissions (code) SELECT unnest($1::varchar[]) ON CONFLICT (code) DO NOTHING`, [
    allPermissions,
  ]);
  for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    await db.query(
      `INSERT INTO roles (name, description) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description`,
      [role, ROLE_DESCRIPTIONS[role]],
    );
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY($2::varchar[]) WHERE r.name = $1
       ON CONFLICT DO NOTHING`,
      [role, permissions],
    );
    await db.query(
      `DELETE FROM role_permissions rp USING roles r, permissions p
       WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = $1 AND NOT (p.code = ANY($2::varchar[]))`,
      [role, permissions],
    );
  }
  return allPermissions.length;
};

/** Ghi (hoặc cập nhật theo email) một tài khoản nội bộ và đặt đúng một vai trò cho nó. */
const upsertInternalUser = async (db, { keycloakUserId, email, name, role, department }) => {
  const { rows } = await db.query(
    `INSERT INTO users (keycloak_user_id, customer_code, email, name, department, is_blocked, email_verified)
     VALUES ($1, NULL, $2, $3, $4, false, true)
     ON CONFLICT (email) DO UPDATE SET keycloak_user_id = EXCLUDED.keycloak_user_id, is_blocked = false, email_verified = true, updated_at = now()
     RETURNING id`,
    [keycloakUserId, email, name, department],
  );
  const userId = rows[0].id;
  await db.query(`DELETE FROM user_roles WHERE user_id = $1`, [userId]);
  await db.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = $2`, [userId, role]);
};

/**
 * Tài khoản thử tạo trước khi nạp dữ liệu có thể đã chiếm mã trong dải KH0001…KH0400. Gỡ mã của chúng (để mã thuộc về
 * đúng khách của bộ dữ liệu) và trả id để cấp mã mới sau khi sequence đã được đẩy lên.
 */
const releaseConflictingCodes = async (db, customers) => {
  const { rows } = await db.query(
    `UPDATE users SET customer_code = NULL, updated_at = now()
     WHERE customer_code = ANY($1::varchar[]) AND NOT (email = ANY($2::varchar[]))
     RETURNING id`,
    [customers.map((c) => c.customerCode), customers.map((c) => c.email)],
  );
  return rows.map((row) => row.id);
};

const upsertCustomers = async (db, customers) => {
  for (const group of chunk(customers, DB_CHUNK)) {
    const values = [];
    const params = [];
    group.forEach((customer, index) => {
      const base = index * 6;
      values.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, false, true, COALESCE($${base + 6}::timestamptz, now()), COALESCE($${base + 6}::timestamptz, now()))`,
      );
      params.push(
        customer.keycloakUserId,
        customer.customerCode,
        customer.email,
        customer.name,
        customer.phone,
        customer.createdAt,
      );
    });
    await db.query(
      // updated_at lấy theo ngày tham gia chứ không phải lúc nạp: tác vụ phát lại hằng đêm của user-access chỉ phát bản ghi
      // vừa thay đổi, không được coi 400 khách của bộ dữ liệu là "vừa thay đổi" (chatbot nạp cùng bộ dữ liệu).
      `INSERT INTO users (keycloak_user_id, customer_code, email, name, phone, is_blocked, email_verified, created_at, updated_at)
       VALUES ${values.join(', ')}
       ON CONFLICT (email) DO UPDATE SET
         keycloak_user_id = EXCLUDED.keycloak_user_id,
         customer_code = EXCLUDED.customer_code,
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         email_verified = true
       WHERE (users.keycloak_user_id, users.customer_code, users.name, users.phone, users.email_verified)
             IS DISTINCT FROM (EXCLUDED.keycloak_user_id, EXCLUDED.customer_code, EXCLUDED.name, EXCLUDED.phone, true)`,
      params,
    );
  }
  await db.query(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT u.id, r.id FROM users u CROSS JOIN roles r
     WHERE r.name = 'CUSTOMER' AND u.customer_code = ANY($1::varchar[])
     ON CONFLICT DO NOTHING`,
    [customers.map((c) => c.customerCode)],
  );
  // Địa chỉ giao hàng của bộ dữ liệu: chỉ thêm cho khách chưa có địa chỉ nào (không đụng địa chỉ khách tự sửa).
  const addresses = customers.flatMap((c) =>
    c.addresses.map((address) => ({ ...address, customer_code: c.customerCode })),
  );
  if (addresses.length > 0) {
    await db.query(
      `INSERT INTO shipping_addresses (user_id, label, full_name, phone, province, district, ward, address_line, is_default,
         created_at, updated_at)
       SELECT u.id, a.label, a.full_name, a.phone, a.province, a.district, a.ward, a.address_line, a.is_default,
              u.created_at, u.created_at
         FROM jsonb_to_recordset($1::jsonb) AS a(customer_code varchar, label varchar, full_name varchar, phone varchar,
              province varchar, district varchar, ward varchar, address_line varchar, is_default boolean)
         JOIN users u ON u.customer_code = a.customer_code
        WHERE NOT EXISTS (SELECT 1 FROM shipping_addresses s WHERE s.user_id = u.id)`,
      [JSON.stringify(addresses)],
    );
  }
};

/** Đẩy sequence lên sau mã lớn nhất đang có (ít nhất sau dải khách mẫu); trả mã kế tiếp sẽ được cấp. Không kéo lùi. */
const advanceSequence = async (db) => {
  await db.query(`CREATE SEQUENCE IF NOT EXISTS ${CUSTOMER_CODE_SEQUENCE} AS bigint START WITH 1`);
  const { rows } = await db.query(
    `SELECT COALESCE(MAX(substring(customer_code FROM 3)::bigint), 0) AS max_code FROM users WHERE customer_code ~ '^KH[0-9]+$'`,
  );
  const maxCode = Math.max(Number(rows[0].max_code), LAST_SEED_CUSTOMER);
  const current = await db.query(`SELECT last_value, is_called FROM ${CUSTOMER_CODE_SEQUENCE}`);
  const lastIssued = current.rows[0].is_called ? Number(current.rows[0].last_value) : 0;
  if (maxCode > lastIssued) await db.query(`SELECT setval('${CUSTOMER_CODE_SEQUENCE}', $1, true)`, [maxCode]);
  return Math.max(maxCode, lastIssued) + 1;
};

const assignNewCodes = async (db, userIds) => {
  for (const id of userIds) {
    await db.query(
      `UPDATE users SET customer_code = 'KH' || lpad(nextval('${CUSTOMER_CODE_SEQUENCE}')::text, 4, '0'), updated_at = now() WHERE id = $1`,
      [id],
    );
  }
};

// ---------- chương trình chính ----------

const main = async () => {
  loadEnv();
  const dataset = await ensureDataset(datasetChoice(process.argv.slice(2)));
  const customers = toSeedCustomers(readTable(dataset, 'shop/customers'));
  console.log(`${describe(dataset)}: ${customers.length} khách mẫu`);

  const customerPassword = required('SEED_CUSTOMER_PASSWORD');
  const internalAccounts = [
    {
      email: required('SEED_ADMIN_EMAIL').toLowerCase(),
      password: required('SEED_ADMIN_PASSWORD'),
      name: 'Quản trị viên',
      role: 'ADMIN',
      department: null,
    },
    {
      email: required('SEED_STAFF_EMAIL').toLowerCase(),
      password: required('SEED_STAFF_PASSWORD'),
      name: 'Nhân viên',
      role: 'STAFF',
      department: 'sales',
    },
  ];

  const db = new Client({
    host: process.env.USER_ACCESS_DB_HOST || 'localhost',
    port: Number(process.env.USER_ACCESS_DB_PORT) || 5432,
    database: required('USER_ACCESS_DB_NAME'),
    user: required('USER_ACCESS_DB_USERNAME'),
    password: required('USER_ACCESS_DB_PASSWORD'),
  });
  await db.connect();

  try {
    const tables = await db.query(`SELECT to_regclass('public.users') AS users, to_regclass('public.roles') AS roles`);
    if (!tables.rows[0].users || !tables.rows[0].roles) {
      throw new Error(
        'Chưa có bảng users/roles. Hãy chạy dịch vụ user-access một lần (npx nx serve user-access) rồi chạy lại.',
      );
    }
    const keycloak = new KeycloakAdmin();
    await keycloak.accessToken();

    const permissionCount = await seedRolesAndPermissions(db);
    console.log(`Vai trò: ${Object.keys(ROLE_PERMISSIONS).length}, quyền: ${permissionCount}`);

    for (const account of internalAccounts) {
      const { id, created } = await keycloak.ensureUser(account, true);
      await upsertInternalUser(db, { ...account, keycloakUserId: id });
      console.log(`Tài khoản ${account.role}: ${created ? 'tạo mới' : 'đã có, đặt lại mật khẩu theo .env'}`);
    }

    // Keycloak trước (chậm vì băm mật khẩu), database sau trong một transaction.
    let createdInKeycloak = 0;
    const withAccounts = await mapWithConcurrency(customers, KEYCLOAK_CONCURRENCY, async (customer) => {
      const { id, created } = await keycloak.ensureUser({
        email: customer.email,
        name: customer.name,
        password: customerPassword,
      });
      if (created) createdInKeycloak += 1;
      return { ...customer, keycloakUserId: id };
    });
    console.log(
      `Keycloak: ${createdInKeycloak} tài khoản khách tạo mới, ${customers.length - createdInKeycloak} đã có`,
    );

    await db.query('BEGIN');
    try {
      const displaced = await releaseConflictingCodes(db, withAccounts);
      await upsertCustomers(db, withAccounts);
      const nextNumber = await advanceSequence(db);
      await assignNewCodes(db, displaced);
      await db.query('COMMIT');
      if (displaced.length > 0)
        console.log(`Đã cấp mã mới cho ${displaced.length} tài khoản tạo trước đó đang chiếm mã của bộ dữ liệu`);
      console.log(
        `Khách hàng: ${withAccounts.length} (mã lớn nhất KH${String(maxCustomerCodeNumber(withAccounts)).padStart(4, '0')})`,
      );
      console.log(`Mã khách hàng kế tiếp: KH${String(nextNumber + displaced.length).padStart(4, '0')}`);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } finally {
    await db.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    // Chỉ in thông báo: đối tượng lỗi của pg có thể kèm giá trị tham số (dữ liệu cá nhân).
    console.error('LỖI:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  ROLE_PERMISSIONS,
  chunk,
  customerCodeNumber,
  mapWithConcurrency,
  maxCustomerCodeNumber,
  toSeedCustomer,
  toSeedCustomers,
};
