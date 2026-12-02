// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PRICE_SOURCE_ORDER_SQL, RESYNC_PRICES_SQL, resyncPrices } = require('./variant-prices');

test('RESYNC_PRICES_SQL: cùng quy tắc nguồn giá với catalog (bán được và còn hàng trước, rồi bán được, rồi id)', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'apps/catalog/src/app/modules/product/utils/price-source.sql.ts'),
    'utf8',
  );
  const catalogOrder = /export const PRICE_SOURCE_ORDER_SQL = `([^`]+)`/.exec(source)?.[1];
  assert.equal(PRICE_SOURCE_ORDER_SQL, catalogOrder);
  assert.equal(
    PRICE_SOURCE_ORDER_SQL,
    '(is_sellable AND coalesce(sale_price, 0) > 0) DESC, (stock_quantity > 0) DESC, id',
  );
  assert.ok(RESYNC_PRICES_SQL.includes(`ORDER BY product_id, ${PRICE_SOURCE_ORDER_SQL}`));
});

test('resyncPrices: in sản phẩm đổi giá theo mã và trả số sản phẩm đổi, số lệch tồn kho', async () => {
  const queries = [];
  const client = {
    query: async (sql) => {
      queries.push(sql);
      if (sql === RESYNC_PRICES_SQL) {
        return {
          rows: [
            { code: 'SP000002', old_sale: 100, old_original: null, new_sale: 90, new_original: 120 },
            { code: 'SP000001', old_sale: 50, old_original: 80, new_sale: 60, new_original: null },
          ],
        };
      }
      return { rows: [{ n: 3 }] };
    },
  };
  const lines = [];
  const counts = await resyncPrices(client, (line) => lines.push(line));
  assert.deepEqual(counts, { pricedProducts: 2, stockDrift: 3 });
  assert.match(lines[0], /SP000001: 50\/80 -> 60\/-/);
  assert.match(lines[1], /SP000002: 100\/- -> 90\/120/);
  assert.equal(queries.length, 2);
});
