/**
 * Chuẩn hoá 1.429 đơn mẫu (DH000001…DH001429, nạp bằng order:seed từ dữ liệu chatbot) cho đúng những gì hệ thống tạo ra
 * được, một lần. Dữ liệu nguồn có 6 phương thức (COD, tiền mặt, chuyển khoản, MoMo, ZaloPay, thẻ) và trạng thái "Đã trả
 * hàng", trong khi đặt hàng chỉ nhận COD và SePay, còn máy trạng thái không có đường nào tới RETURNED.
 *
 *   node tools/seed/order-history-normalize.js [--apply]
 * Trên máy chủ: bash tools/deploy/demo-data.sh normalize [--apply]. Mặc định chỉ in kế hoạch; `--apply` ghi trong MỘT
 * transaction và ghi dấu `order-history-normalize:v1` vào data_backfills của order_db (chạy lại không làm gì).
 *
 * Quy tắc (theo order-state.util.ts, payment-expiry.service.ts, payment.service.ts, staff-order.service.ts):
 *  - Phương thức: 60% COD, 40% SePay, gán cố định theo hàm băm mã đơn.
 *  - Đã giao: COD thu tiền lúc giao; SePay thu tiền (webhook) 4 phút sau khi đặt, có dòng bank_transfers MATCHED.
 *  - Đang giao: COD chưa thu (UNPAID, payments PENDING); SePay đã thu.
 *  - Đã huỷ: COD = khách tự huỷ lúc chờ xác nhận (lý do của khách); SePay = quá hạn chuyển khoản (SYSTEM, "Quá hạn thanh
 *    toán chuyển khoản", thanh toán FAILED, payments EXPIRED, lý do PAYMENT_EXPIRED).
 *  - Đã trả hàng → Đã huỷ khi đang giao (nhân viên, "Giao hàng không thành công: khách không nhận hàng"); SePay đã thu
 *    tiền thì ghi luôn "Đã hoàn tiền" (refunded_at, refunded_by, refund_reference, dòng lịch sử "Đã hoàn tiền: FT…")
 *    để không còn đơn "Cần hoàn tiền" giả.
 *  - Lịch sử trạng thái dựng lại đủ từng bước như đơn đặt trên web (INITIALIZING → … ), người ghi là mã khách, SYSTEM
 *    hoặc nhân viên (id và email lấy từ đơn đã được nhân viên xử lý trên hệ thống).
 *  - Mọi mốc thời gian cũ hơn 26 giờ (ngoài cửa sổ phát lại sự kiện ban đêm và không trùng tác vụ huỷ đơn quá hạn: không
 *    còn payments PENDING của SePay). Đơn gần hiện tại thì các bước được dồn lại trước mốc đó.
 *  - Thêm dòng bank_transfers cho mọi đơn SePay đã thu tiền chưa có dòng nào (đơn mẫu và đơn "Dữ liệu demo · lịch sử").
 * Bản sao đơn bên chatbot cập nhật riêng bằng lệnh resync-orders của ai-bridge.
 * Kết nối: ORDER_DB_* và USER_ACCESS_DB_*; thiếu thì đọc .env ở gốc repo.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKFILL_NAME = 'order-history-normalize:v1';
const FIRST_GENERATED_NUMBER = 1430;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const REPLAY_SAFE_MS = 26 * HOUR;
const COD_SHARE = 0.6;
const SEPAY_HOLD_MS = 30 * MINUTE;
const SEPAY_PAID_AFTER_MS = 4 * MINUTE;
const SYSTEM = 'SYSTEM';
const PAID_REASON = 'Đã nhận đủ tiền chuyển khoản';
const EXPIRED_REASON = 'Quá hạn thanh toán chuyển khoản';
const EXPIRED_FAILURE = 'PAYMENT_EXPIRED';
const FAILED_DELIVERY_REASON = 'Giao hàng không thành công: khách không nhận hàng';
const REFUND_NOTE = 'Hoàn tiền đơn giao không thành công';
const CUSTOMER_CANCEL_REASONS = [
  'Mình đặt nhầm sản phẩm, sẽ đặt lại sau.',
  'Mình muốn đổi địa chỉ nhận hàng.',
  'Mình muốn đổi sang phân loại khác.',
  'Mình đã mua được ở cửa hàng gần nhà.',
];

// ---------- hàm thuần ----------

const unit = (key) => parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 8), 16) / 0x100000000;
const digits = (key, length) =>
  String(parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 12), 16))
    .padStart(length, '0')
    .slice(-length);

const methodOf = (orderCode) => (unit(`method:${orderCode}`) < COD_SHARE ? 'COD' : 'SEPAY');
const paymentCodeOf = (orderCode) => `LB${orderCode.slice(2)}`;

/**
 * Trạng thái, thanh toán và các bước lịch sử mới của một đơn mẫu.
 * @param order { orderCode, customerCode, createdAt (Date), orderStatus (trạng thái gốc), totalAmount }
 * @param staff { id, email } nhân viên ghi các bước xác nhận / giao / huỷ khi giao / hoàn tiền
 * @param cutoff mốc mới nhất được phép (now - 26 giờ)
 */
const planOrder = (order, staff, cutoff) => {
  const method = methodOf(order.orderCode);
  const sepay = method === 'SEPAY';
  const customer = order.customerCode;
  const steps = [{ status: 'INITIALIZING', offset: 0, by: customer, reason: null }];
  let paidOffset = null;
  let refund = null;

  if (sepay) {
    steps.push({ status: 'PENDING_PAYMENT', offset: 2000, by: customer, reason: null });
  }
  const original = order.orderStatus;
  const status = original === 'RETURNED' ? 'CANCELLED' : original;

  if (original === 'CANCELLED' && sepay) {
    steps.push({ status: 'CANCELLED', offset: SEPAY_HOLD_MS, by: SYSTEM, reason: EXPIRED_REASON });
  } else if (original === 'CANCELLED') {
    const reason =
      CUSTOMER_CANCEL_REASONS[Math.floor(unit(`reason:${order.orderCode}`) * CUSTOMER_CANCEL_REASONS.length)];
    steps.push({ status: 'PENDING_CONFIRMATION', offset: 2000, by: customer, reason: null });
    steps.push({ status: 'CANCELLED', offset: 40 * MINUTE, by: customer, reason });
  } else {
    if (sepay) {
      paidOffset = SEPAY_PAID_AFTER_MS;
      steps.push({ status: 'PENDING_CONFIRMATION', offset: paidOffset, by: SYSTEM, reason: PAID_REASON });
    } else {
      steps.push({ status: 'PENDING_CONFIRMATION', offset: 2000, by: customer, reason: null });
    }
    steps.push({ status: 'CONFIRMED', offset: 3 * HOUR, by: staff.id, reason: null });
    steps.push({ status: 'SHIPPING', offset: DAY, by: staff.id, reason: null });
    if (original === 'DELIVERED') {
      steps.push({ status: 'DELIVERED', offset: 2 * DAY + 4 * HOUR, by: staff.id, reason: null });
      if (!sepay) paidOffset = 2 * DAY + 4 * HOUR;
    } else if (original === 'RETURNED') {
      steps.push({ status: 'CANCELLED', offset: 2 * DAY + 6 * HOUR, by: staff.id, reason: FAILED_DELIVERY_REASON });
      if (sepay) {
        refund = { reference: `FT${digits(`refund:${order.orderCode}`, 11)}` };
        steps.push({
          status: 'CANCELLED',
          offset: 3 * DAY + 2 * HOUR,
          by: staff.id,
          reason: `Đã hoàn tiền: ${refund.reference}`,
          refund: true,
        });
      }
    }
  }

  // Dồn các bước vào trước mốc cutoff khi đơn quá gần hiện tại (giữ thứ tự, tỷ lệ khoảng cách).
  const created = order.createdAt.getTime();
  const last = steps[steps.length - 1].offset;
  const room = cutoff.getTime() - created;
  const scale = last > 0 && created + last > cutoff.getTime() ? Math.max(room, 0) / last : 1;
  const at = (offset) => new Date(created + Math.floor(offset * scale));
  const timeline = steps.map((step) => ({ ...step, at: at(step.offset) }));

  const paidAt = paidOffset === null ? null : at(paidOffset);
  const cancelStep = timeline.find((step) => step.status === 'CANCELLED');
  const refundStep = timeline.find((step) => step.refund);
  const expired = original === 'CANCELLED' && sepay;

  let paymentStatus;
  let recordStatus;
  if (status === 'CANCELLED' && !paidAt) {
    paymentStatus = expired ? 'FAILED' : 'CANCELLED';
    recordStatus = expired ? 'EXPIRED' : 'CANCELLED';
  } else if (paidAt) {
    paymentStatus = 'PAID';
    recordStatus = 'PAID';
  } else {
    paymentStatus = 'UNPAID';
    recordStatus = 'PENDING';
  }

  return {
    orderCode: order.orderCode,
    method,
    status,
    paymentStatus,
    recordStatus,
    paidAt,
    paidAmount: paidAt ? order.totalAmount : 0,
    dueAt: sepay ? at(SEPAY_HOLD_MS) : null,
    cancelledAt: cancelStep ? cancelStep.at : null,
    cancelReason: cancelStep ? cancelStep.reason : null,
    failureReason: expired ? EXPIRED_FAILURE : null,
    handledBy: timeline.some((step) => step.by === staff.id) ? staff.id : null,
    refund: refund ? { reference: refund.reference, at: refundStep.at, by: staff.email, note: REFUND_NOTE } : null,
    timeline: timeline.map(({ status: stepStatus, at: stepAt, by, reason }) => ({
      status: stepStatus,
      at: stepAt,
      by,
      reason,
    })),
    updatedAt: timeline[timeline.length - 1].at,
  };
};

/** Dòng bank_transfers giống webhook SePay thật (raw cùng dạng). */
const transferOf = ({ orderCode, amount, paidAt, gateway, accountNumber }) => {
  const reference = `FT${digits(`transfer:${orderCode}`, 9)}`;
  const content = `${paymentCodeOf(orderCode)} thanh toan don hang`;
  const vn = new Date(paidAt.getTime() + 7 * HOUR).toISOString().slice(0, 19).replace('T', ' ');
  return {
    sepayId: `SEED-${orderCode}`,
    gateway,
    accountNumber,
    content,
    amount,
    reference,
    transactionDate: new Date(Math.floor(paidAt.getTime() / 1000) * 1000),
    raw: {
      id: `SEED-${orderCode}`,
      code: null,
      content,
      gateway,
      subAccount: null,
      accumulated: 0,
      description: `BankAPINotify ${content}`,
      transferType: 'in',
      accountNumber,
      referenceCode: reference,
      transferAmount: amount,
      transactionDate: vn,
    },
  };
};

// ---------- database ----------

const loadEnv = () => {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
};

const connect = async (prefix) => {
  const { Client } = require('pg');
  const need = (name) => {
    const value = process.env[`${prefix}_${name}`];
    if (!value) throw new Error(`Thiếu biến môi trường ${prefix}_${name}`);
    return value;
  };
  const client = new Client({
    host: process.env[`${prefix}_HOST`] || 'localhost',
    port: Number(process.env[`${prefix}_PORT`]) || 5432,
    database: need('NAME'),
    user: need('USERNAME'),
    password: need('PASSWORD'),
  });
  await client.connect();
  return client;
};

const SEED_FILTER = `o.order_code ~ '^DH[0-9]+$' AND substring(o.order_code from 3)::bigint < ${FIRST_GENERATED_NUMBER}`;

const insertTransfer = (db, paymentId, transfer, createdAt) =>
  db.query(
    `INSERT INTO bank_transfers (created_at, updated_at, sepay_id, payment_id, gateway, account_number, content, code,
       transfer_type, transfer_amount, reference_code, transaction_date, status, issue, excess_amount, raw)
     VALUES ($1, $1, $2, $3, $4, $5, $6, NULL, 'in', $7, $8, $9, 'MATCHED', NULL, 0, $10)
     ON CONFLICT (sepay_id) DO NOTHING`,
    [
      createdAt,
      transfer.sepayId,
      paymentId,
      transfer.gateway,
      transfer.accountNumber,
      transfer.content,
      transfer.amount,
      transfer.reference,
      transfer.transactionDate,
      JSON.stringify(transfer.raw),
    ],
  );

const count = (rows, key) => rows.reduce((map, row) => map.set(row[key], (map.get(row[key]) ?? 0) + 1), new Map());

const main = async () => {
  const apply = process.argv.includes('--apply');
  loadEnv();
  const db = await connect('ORDER_DB');
  const users = await connect('USER_ACCESS_DB');
  try {
    await db.query(
      `CREATE TABLE IF NOT EXISTS data_backfills (name varchar(120) PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now(),
         details jsonb)`,
    );
    const done = (await db.query(`SELECT ran_at FROM data_backfills WHERE name = $1`, [BACKFILL_NAME])).rows[0];
    if (done) {
      console.log(`Đã chuẩn hoá lúc ${done.ran_at.toISOString()}: không làm gì.`);
      return;
    }

    // Nhân viên đầu tiên (role STAFF): handled_by và changed_by của đơn ghi id người dùng, refunded_by ghi email.
    const staffRow = (
      await users.query(
        `SELECT u.id, u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE r.name = 'STAFF' ORDER BY u.id LIMIT 1`,
      )
    ).rows[0];
    if (!staffRow?.email) throw new Error('Không có tài khoản nhân viên (role STAFF) trong user_access_db.');
    const staff = { id: String(staffRow.id), email: staffRow.email };

    const real = (
      await db.query(
        `SELECT gateway, account_number FROM bank_transfers WHERE sepay_id !~ '^SEED-' ORDER BY id DESC LIMIT 1`,
      )
    ).rows[0];
    const gateway = real?.gateway || process.env.SEPAY_GATEWAY || 'MBBank';
    const accountNumber = real?.account_number || process.env.SEPAY_ACCOUNT_NUMBER || '';

    const orders = (
      await db.query(
        `SELECT o.id, o.order_code, o.customer_code, o.created_at, o.order_status, o.payment_method, o.total_amount, p.id AS payment_id
           FROM orders o LEFT JOIN payments p ON p.order_id = o.id
          WHERE ${SEED_FILTER} ORDER BY o.id`,
      )
    ).rows;
    if (orders.some((row) => !row.payment_id)) throw new Error('Có đơn mẫu không có dòng payments.');

    const cutoff = new Date(Date.now() - REPLAY_SAFE_MS);
    const plans = orders.map((row) => ({
      row,
      plan: planOrder(
        {
          orderCode: row.order_code,
          customerCode: row.customer_code,
          createdAt: row.created_at,
          orderStatus: row.order_status,
          totalAmount: Number(row.total_amount),
        },
        staff,
        cutoff,
      ),
    }));

    console.log(`Đơn mẫu: ${orders.length}. Nhân viên ghi các bước: id ${staff.id}.`);
    console.log('Phương thức trước:', JSON.stringify(Object.fromEntries(count(orders, 'payment_method'))));
    console.log(
      'Phương thức sau  :',
      JSON.stringify(
        Object.fromEntries(
          count(
            plans.map((p) => ({ m: p.plan.method })),
            'm',
          ),
        ),
      ),
    );
    console.log('Trạng thái trước :', JSON.stringify(Object.fromEntries(count(orders, 'order_status'))));
    console.log(
      'Trạng thái sau   :',
      JSON.stringify(
        Object.fromEntries(
          count(
            plans.map((p) => ({ s: p.plan.status })),
            's',
          ),
        ),
      ),
    );
    console.log(
      'Thanh toán sau   :',
      JSON.stringify(
        Object.fromEntries(
          count(
            plans.map((p) => ({ k: `${p.plan.method}/${p.plan.status}/${p.plan.paymentStatus}` })),
            'k',
          ),
        ),
      ),
    );
    console.log(`Đã hoàn tiền (trả hàng cũ, SePay): ${plans.filter((p) => p.plan.refund).length}`);
    console.log(
      `Dòng bank_transfers sẽ thêm cho đơn mẫu: ${plans.filter((p) => p.plan.method === 'SEPAY' && p.plan.paidAt).length}`,
    );

    const demoPaid = (
      await db.query(
        `SELECT o.order_code, o.total_amount, p.id AS payment_id, p.paid_at
           FROM orders o JOIN payments p ON p.order_id = o.id
          WHERE o.note LIKE 'Dữ liệu demo · lịch sử%' AND o.payment_method = 'SEPAY' AND p.status = 'PAID'
            AND NOT EXISTS (SELECT 1 FROM bank_transfers t WHERE t.payment_id = p.id)`,
      )
    ).rows;
    console.log(`Dòng bank_transfers sẽ thêm cho đơn "Dữ liệu demo · lịch sử": ${demoPaid.length}`);
    if (!apply) {
      console.log('Chạy thử, chưa ghi. Thêm --apply để ghi.');
      return;
    }

    await db.query('BEGIN');
    try {
      for (const { row, plan } of plans) {
        await db.query(
          `UPDATE orders SET payment_method = $2, payment_status = $3, order_status = $4, paid_at = $5, cancelled_at = $6,
             cancel_reason = $7, payment_failure_reason = $8, handled_by = $9, refund_required = false, refunded_at = $10,
             refunded_by = $11, refund_reference = $12, refund_note = $13, updated_at = $14
           WHERE id = $1`,
          [
            row.id,
            plan.method,
            plan.paymentStatus,
            plan.status,
            plan.paidAt,
            plan.cancelledAt,
            plan.cancelReason,
            plan.failureReason,
            plan.handledBy,
            plan.refund?.at ?? null,
            plan.refund?.by ?? null,
            plan.refund?.reference ?? null,
            plan.refund?.note ?? null,
            plan.updatedAt,
          ],
        );
        await db.query(
          `UPDATE payments SET method = $2, status = $3, paid_amount = $4, transfer_content = $5, due_at = $6, paid_at = $7,
             updated_at = $8 WHERE id = $1`,
          [
            row.payment_id,
            plan.method,
            plan.recordStatus,
            plan.paidAmount,
            paymentCodeOf(row.order_code),
            plan.dueAt,
            plan.paidAt,
            plan.paidAt ?? plan.updatedAt,
          ],
        );
        await db.query(`DELETE FROM order_status_history WHERE order_id = $1`, [row.id]);
        for (const step of plan.timeline) {
          await db.query(
            `INSERT INTO order_status_history (order_id, status, changed_by, reason, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $5)`,
            [row.id, step.status, step.by, step.reason, step.at],
          );
        }
        if (plan.method === 'SEPAY' && plan.paidAt) {
          const transfer = transferOf({
            orderCode: row.order_code,
            amount: Number(row.total_amount),
            paidAt: plan.paidAt,
            gateway,
            accountNumber,
          });
          await insertTransfer(db, row.payment_id, transfer, plan.paidAt);
        }
      }
      for (const row of demoPaid) {
        const transfer = transferOf({
          orderCode: row.order_code,
          amount: Number(row.total_amount),
          paidAt: row.paid_at,
          gateway,
          accountNumber,
        });
        await insertTransfer(db, row.payment_id, transfer, row.paid_at);
      }
      await db.query(`INSERT INTO data_backfills (name, details) VALUES ($1, $2)`, [
        BACKFILL_NAME,
        JSON.stringify({ orders: plans.length, demoTransfers: demoPaid.length, staff: staff.id }),
      ]);
      await db.query('COMMIT');
      console.log(`Đã chuẩn hoá ${plans.length} đơn mẫu, thêm chuyển khoản cho ${demoPaid.length} đơn demo.`);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } finally {
    await db.end();
    await users.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error('LỖI:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { planOrder, transferOf, methodOf, paymentCodeOf, CUSTOMER_CANCEL_REASONS };
