/**
 * Nạp danh mục sản phẩm mẫu cho catalog_db từ bộ dữ liệu (tools/seed/seed-data.js, phần `shop/`): loại da, thương hiệu,
 * cây danh mục (slug), sản phẩm SP000001… (2.288 ở bộ đầy đủ, vài chục ở bộ dữ liệu thử; slug, mô tả HTML, nhãn phân
 * loại, số đã bán và điểm đánh giá có từ trước), ảnh, biến thể (tên, giá, tồn kho, ảnh, "đang bán"). Bộ dữ liệu đã là
 * trạng thái cuối, không cần lệnh sửa nào sau đó. Chatbot nạp cùng bộ dữ liệu nên hai bên cùng mã SP.
 *
 * Chạy:  npx nx run catalog:seed -- --sample | --full      (hoặc node tools/seed/catalog-products.js --sample)
 * --sample: bộ dữ liệu thử trong git; --full: bộ đầy đủ mới nhất trong data/seed-data/ (xem tools/seed/seed-data.js).
 *
 * Yêu cầu: PostgreSQL đang chạy và dịch vụ catalog đã khởi động ít nhất một lần (để tạo bảng).
 * Chạy lại nhiều lần không sinh trùng, lần sau không đổi gì nếu dữ liệu không đổi ("có thì cập nhật, chưa có thì thêm"):
 *  - khoá nghiệp vụ: tên loại da, tên thương hiệu, slug danh mục, mã SP, (sản phẩm, tên biến thể bỏ hoa thường và dấu
 *    câu), (sản phẩm, link ảnh). Bảng còn trống thì giữ luôn id của bộ dữ liệu (và đẩy sequence lên sau id lớn nhất);
 *  - sản phẩm, biến thể đã có: cập nhật chữ, giá, ảnh, cờ "đang bán"; KHÔNG ghi đè các số do hệ thống tự duy trì (tồn kho,
 *    đã bán, điểm và số lượt đánh giá): các số này chỉ ghi khi thêm mới;
 *  - biến thể không còn trong bộ dữ liệu thì xoá nếu chưa có giữ hàng hay flash sale nào trỏ tới; ảnh không còn thì xoá
 *    (trừ ảnh quản trị tải lên kho ảnh, có public_id); sản phẩm quản trị tự thêm không bị đụng tới;
 *  - tồn kho sản phẩm = tổng tồn kho biến thể; giá sản phẩm theo biến thể làm nguồn giá (tools/seed/variant-prices.js);
 *  - tạo chỉ mục UQ_product_variants_product_title nếu chưa có (synchronize của TypeORM không tạo được chỉ mục này).
 * Script ghi thẳng database, không phát sự kiện Kafka (chatbot nạp cùng bộ dữ liệu).
 */
const { datasetChoice, describe, ensureDataset, loadEnv, readTable } = require('./seed-data');
const { resyncPrices } = require('./variant-prices');

const CHUNK = 500;
const TITLE_INDEX = 'UQ_product_variants_product_title';

/** Khoá so tên biến thể: chữ thường, chỉ giữ chữ và số (bỏ khoảng trắng, dấu câu; giữ dấu tiếng Việt). */
const duplicateKey = (title) =>
  String(title ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Cùng quy tắc với `duplicateKey`, viết bằng SQL. */
const TITLE_KEY = (alias) => `regexp_replace(lower(${alias}.title), '[^[:alnum:]]+', '', 'g')`;

// ---------- hàm thuần ----------

/** Danh mục theo cấp (cha trước con), trong cùng cấp theo id; báo lỗi khi cha không có trong bộ dữ liệu. */
const orderCategories = (categories) => {
  const slugs = new Set(categories.map((category) => category.slug));
  for (const category of categories) {
    if (category.parent && !slugs.has(category.parent))
      throw new Error(`Danh mục ${category.slug}: không có danh mục cha ${category.parent}`);
  }
  return [...categories].sort((a, b) => a.level - b.level || a.id - b.id);
};

/** Mỗi sản phẩm không có hai biến thể trùng tên (theo `duplicateKey`), mọi biến thể trỏ tới sản phẩm có trong bộ dữ liệu. */
const checkVariants = (variants, productCodes) => {
  const seen = new Set();
  for (const variant of variants) {
    if (!productCodes.has(variant.product))
      throw new Error(`Biến thể ${variant.id}: không có sản phẩm ${variant.product}`);
    const key = `${variant.product}|${duplicateKey(variant.title)}`;
    if (seen.has(key)) throw new Error(`Sản phẩm ${variant.product} có hai biến thể trùng tên "${variant.title}"`);
    seen.add(key);
  }
};

/** Ảnh của sản phẩm thành dòng (mã SP, link, thứ tự, ảnh chính); bỏ link trùng trong cùng sản phẩm. */
const imageRows = (products) =>
  products.flatMap((product) => {
    const seen = new Set();
    return (product.images ?? [])
      .filter((image) => image.url && !seen.has(image.url) && seen.add(image.url))
      .map((image) => ({
        code: product.code,
        url: image.url,
        public_id: image.public_id ?? null,
        sort_order: image.sort_order,
        is_primary: image.is_primary,
      }));
  });

// ---------- ghi database ----------

/** Tạo bảng tạm `name` theo `columns` ({ tên: kiểu }) rồi đổ `rows` vào theo từng lô qua jsonb_to_recordset. */
const stage = async (client, name, columns, rows) => {
  const definition = Object.entries(columns)
    .map(([column, type]) => `${column} ${type}`)
    .join(', ');
  await client.query(`CREATE TEMP TABLE ${name} (${definition}) ON COMMIT DROP`);
  const names = Object.keys(columns).join(', ');
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK).map((row) => {
      const picked = {};
      for (const column of Object.keys(columns)) picked[column] = row[column] ?? null;
      return picked;
    });
    await client.query(
      `INSERT INTO ${name} (${names}) SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS x(${definition})`,
      [JSON.stringify(chunk)],
    );
  }
};

const isEmpty = async (client, table) =>
  (await client.query(`SELECT NOT EXISTS (SELECT 1 FROM ${table}) AS empty`)).rows[0].empty;

/** Đẩy sequence id của bảng lên sau id lớn nhất (sau khi thêm dòng với id của bộ dữ liệu). */
const advanceIdSequence = async (client, table) => {
  await client.query(
    `SELECT setval(pg_get_serial_sequence($1, 'id'), GREATEST((SELECT max(id) FROM ${table}), 1))
      WHERE pg_get_serial_sequence($1, 'id') IS NOT NULL`,
    [table],
  );
};

const PRODUCT_COLUMNS = {
  id: 'bigint',
  code: 'varchar',
  name: 'varchar',
  name_en: 'varchar',
  slug: 'varchar',
  sku: 'varchar',
  brand: 'varchar',
  category: 'varchar',
  sale_price: 'int',
  original_price: 'int',
  stock_quantity: 'int',
  sold_count: 'int',
  rating_avg: 'numeric',
  review_count: 'int',
  imported_sold_count: 'int',
  imported_rating_avg: 'numeric',
  imported_review_count: 'int',
  volume: 'varchar',
  origin: 'varchar',
  benefits: 'text',
  short_description: 'text',
  description: 'text',
  description_html: 'text',
  ingredients: 'text',
  usage_instructions: 'text',
  is_active: 'boolean',
  variant_label: 'varchar',
  created_at: 'timestamptz',
};
/** Cột sản phẩm ghi lại khi chạy lại (không có các số do hệ thống duy trì: tồn kho, đã bán, đánh giá; không có created_at). */
const PRODUCT_UPDATES = [
  'name',
  'name_en',
  'slug',
  'sku',
  'brand_id',
  'category_id',
  'sale_price',
  'original_price',
  'imported_sold_count',
  'imported_rating_avg',
  'imported_review_count',
  'volume',
  'origin',
  'benefits',
  'short_description',
  'description',
  'description_html',
  'ingredients',
  'usage_instructions',
  'is_active',
  'variant_label',
];

const seedCatalog = async (client, data, log) => {
  const empty = {};
  for (const table of ['skin_types', 'brands', 'categories', 'products', 'product_variants']) {
    empty[table] = await isEmpty(client, table);
  }

  // 1. Loại da.
  await stage(client, 'seed_skin_types', { id: 'smallint', name: 'varchar' }, data.skinTypes);
  await client.query(
    `INSERT INTO skin_types (${empty.skin_types ? 'id, ' : ''}name)
     SELECT ${empty.skin_types ? 'id, ' : ''}name FROM seed_skin_types ORDER BY id ON CONFLICT (name) DO NOTHING`,
  );

  // 2. Thương hiệu.
  await stage(
    client,
    'seed_brands',
    { id: 'bigint', name: 'varchar', slug: 'varchar', origin_country: 'varchar', logo_url: 'varchar' },
    data.brands,
  );
  await client.query(
    `INSERT INTO brands (${empty.brands ? 'id, ' : ''}name, slug, origin_country, logo_url)
     SELECT ${empty.brands ? 'id, ' : ''}name, slug, origin_country, logo_url FROM seed_brands ORDER BY id
     ON CONFLICT (name) DO UPDATE SET slug = EXCLUDED.slug, origin_country = EXCLUDED.origin_country,
       logo_url = EXCLUDED.logo_url, updated_at = now()
     WHERE (brands.slug, brands.origin_country, brands.logo_url)
           IS DISTINCT FROM (EXCLUDED.slug, EXCLUDED.origin_country, EXCLUDED.logo_url)`,
  );

  // 3. Danh mục: từng cấp, cha trước con (khoá là slug).
  const categories = orderCategories(data.categories);
  await stage(
    client,
    'seed_categories',
    {
      id: 'bigint',
      parent: 'varchar',
      name: 'varchar',
      slug: 'varchar',
      level: 'smallint',
      sort_order: 'int',
      is_active: 'boolean',
    },
    categories,
  );
  for (const level of [...new Set(categories.map((category) => category.level))]) {
    await client.query(
      `INSERT INTO categories (${empty.categories ? 'id, ' : ''}parent_id, name, slug, level, sort_order, is_active)
       SELECT ${empty.categories ? 's.id, ' : ''}p.id, s.name, s.slug, s.level, s.sort_order, s.is_active
         FROM seed_categories s LEFT JOIN categories p ON p.slug = s.parent
        WHERE s.level = $1 ORDER BY s.id
       ON CONFLICT (slug) DO UPDATE SET parent_id = EXCLUDED.parent_id, name = EXCLUDED.name, level = EXCLUDED.level,
         sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active, updated_at = now()
       WHERE (categories.parent_id, categories.name, categories.level, categories.sort_order, categories.is_active)
             IS DISTINCT FROM (EXCLUDED.parent_id, EXCLUDED.name, EXCLUDED.level, EXCLUDED.sort_order, EXCLUDED.is_active)`,
      [level],
    );
  }

  // 4. Sản phẩm.
  await stage(client, 'seed_products', PRODUCT_COLUMNS, data.products);
  const insertColumns = Object.keys(PRODUCT_COLUMNS)
    .filter((column) => (column === 'id' ? empty.products : true))
    .map((column) => (column === 'brand' ? 'brand_id' : column === 'category' ? 'category_id' : column));
  const selectColumns = insertColumns.map((column) =>
    column === 'brand_id' ? 'b.id' : column === 'category_id' ? 'c.id' : `s.${column}`,
  );
  const products = await client.query(
    `INSERT INTO products (${insertColumns.join(', ')}, updated_at)
     SELECT ${selectColumns.join(', ')}, s.created_at
       FROM seed_products s LEFT JOIN brands b ON b.name = s.brand LEFT JOIN categories c ON c.slug = s.category
      ORDER BY s.code
     ON CONFLICT (code) DO UPDATE SET ${PRODUCT_UPDATES.map((column) => `${column} = EXCLUDED.${column}`).join(', ')},
       updated_at = now()
     WHERE (${PRODUCT_UPDATES.map((column) => `products.${column}`).join(', ')})
           IS DISTINCT FROM (${PRODUCT_UPDATES.map((column) => `EXCLUDED.${column}`).join(', ')})`,
  );
  await client.query(`CREATE TEMP TABLE seed_product_ids ON COMMIT DROP AS
    SELECT p.id, p.code FROM products p JOIN seed_products s ON s.code = p.code`);

  // 5. Loại da của sản phẩm (bảng nối, không có id riêng).
  await stage(
    client,
    'seed_product_skin_types',
    { code: 'varchar', name: 'varchar' },
    data.products.flatMap((product) =>
      [...new Set(product.skin_types ?? [])].map((name) => ({ code: product.code, name })),
    ),
  );
  await client.query(
    `DELETE FROM product_skin_types ps USING seed_product_ids i
      WHERE ps.product_id = i.id
        AND NOT EXISTS (SELECT 1 FROM seed_product_skin_types s JOIN skin_types t ON t.name = s.name
                         WHERE s.code = i.code AND t.id = ps.skin_type_id)`,
  );
  await client.query(
    `INSERT INTO product_skin_types (product_id, skin_type_id)
     SELECT i.id, t.id FROM seed_product_skin_types s JOIN seed_product_ids i ON i.code = s.code
       JOIN skin_types t ON t.name = s.name
     ON CONFLICT DO NOTHING`,
  );

  // 6. Ảnh: khớp theo (sản phẩm, link).
  await stage(
    client,
    'seed_images',
    { code: 'varchar', url: 'varchar', public_id: 'varchar', sort_order: 'int', is_primary: 'boolean' },
    imageRows(data.products),
  );
  const removedImages = await client.query(
    `DELETE FROM product_images pi USING seed_product_ids i
      WHERE pi.product_id = i.id AND pi.public_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM seed_images s WHERE s.code = i.code AND s.url = pi.url)`,
  );
  await client.query(
    `UPDATE product_images pi SET sort_order = s.sort_order, is_primary = s.is_primary, updated_at = now()
       FROM seed_images s JOIN seed_product_ids i ON i.code = s.code
      WHERE pi.product_id = i.id AND pi.url = s.url
        AND (pi.sort_order, pi.is_primary) IS DISTINCT FROM (s.sort_order, s.is_primary)`,
  );
  const insertedImages = await client.query(
    `INSERT INTO product_images (product_id, url, public_id, sort_order, is_primary)
     SELECT i.id, s.url, s.public_id, s.sort_order, s.is_primary
       FROM seed_images s JOIN seed_product_ids i ON i.code = s.code
      WHERE NOT EXISTS (SELECT 1 FROM product_images pi WHERE pi.product_id = i.id AND pi.url = s.url)
      ORDER BY s.code, s.sort_order`,
  );

  // 7. Biến thể: khớp theo (sản phẩm, tên bỏ hoa thường và dấu câu); thêm theo đúng thứ tự id của bộ dữ liệu vì thứ tự
  //    id quyết định biến thể làm nguồn giá.
  await stage(
    client,
    'seed_variants',
    {
      ord: 'int',
      id: 'bigint',
      product: 'varchar',
      title: 'varchar',
      sku: 'varchar',
      sale_price: 'int',
      original_price: 'int',
      stock_quantity: 'int',
      image_url: 'varchar',
      is_sellable: 'boolean',
    },
    data.variants.map((variant, index) => ({ ...variant, ord: index })),
  );
  const updatedVariants = await client.query(
    `UPDATE product_variants v
        SET title = s.title, sku = s.sku, sale_price = s.sale_price, original_price = s.original_price,
            image_url = s.image_url, is_sellable = s.is_sellable, updated_at = now()
       FROM seed_variants s JOIN seed_product_ids i ON i.code = s.product
      WHERE v.product_id = i.id AND ${TITLE_KEY('v')} = ${TITLE_KEY('s')}
        AND (v.title, v.sku, v.sale_price, v.original_price, v.image_url, v.is_sellable)
            IS DISTINCT FROM (s.title, s.sku, s.sale_price, s.original_price, s.image_url, s.is_sellable)`,
  );
  const insertedVariants = await client.query(
    `INSERT INTO product_variants (${empty.product_variants ? 'id, ' : ''}product_id, title, sku, sale_price,
       original_price, stock_quantity, image_url, is_sellable)
     SELECT ${empty.product_variants ? 's.id, ' : ''}i.id, s.title, s.sku, s.sale_price, s.original_price,
            s.stock_quantity, s.image_url, s.is_sellable
       FROM seed_variants s JOIN seed_product_ids i ON i.code = s.product
      WHERE NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = i.id AND ${TITLE_KEY('v')} = ${TITLE_KEY('s')})
      ORDER BY s.ord`,
  );
  const removedVariants = await client.query(
    `DELETE FROM product_variants v USING seed_product_ids i
      WHERE v.product_id = i.id
        AND NOT EXISTS (SELECT 1 FROM seed_variants s WHERE s.product = i.code AND ${TITLE_KEY('s')} = ${TITLE_KEY('v')})
        AND NOT EXISTS (SELECT 1 FROM stock_reservations r WHERE r.variant_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM flash_sale_items f WHERE f.variant_id = v.id)`,
  );

  // 8. Tồn kho sản phẩm = tổng tồn kho biến thể.
  const restocked = await client.query(
    `UPDATE products p SET stock_quantity = t.total, updated_at = now()
       FROM (SELECT v.product_id, sum(v.stock_quantity)::int AS total FROM product_variants v
               JOIN seed_product_ids i ON i.id = v.product_id GROUP BY v.product_id) t
      WHERE p.id = t.product_id AND p.stock_quantity <> t.total`,
  );

  // 9. Chỉ mục tên biến thể (entity khai với synchronize: false).
  await client.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS "${TITLE_INDEX}" ON product_variants (product_id, lower(btrim(title)))`,
  );

  // 10. Giá sản phẩm theo biến thể làm nguồn giá (bộ dữ liệu đã khớp: thường không đổi gì).
  const prices = await resyncPrices(client, log);

  for (const [table, wasEmpty] of Object.entries(empty)) if (wasEmpty) await advanceIdSequence(client, table);

  return {
    products: products.rowCount,
    images: { inserted: insertedImages.rowCount, removed: removedImages.rowCount },
    variants: {
      inserted: insertedVariants.rowCount,
      updated: updatedVariants.rowCount,
      removed: removedVariants.rowCount,
    },
    restocked: restocked.rowCount,
    repriced: prices.pricedProducts,
  };
};

/** Phần catalog của bộ dữ liệu (`{ dir, manifest }` của ensureDataset). */
const readCatalog = (dataset) => {
  const data = {
    skinTypes: readTable(dataset, 'shop/skin_types'),
    brands: readTable(dataset, 'shop/brands'),
    categories: readTable(dataset, 'shop/categories'),
    products: readTable(dataset, 'shop/products'),
    variants: readTable(dataset, 'shop/product_variants'),
  };
  checkVariants(data.variants, new Set(data.products.map((product) => product.code)));
  return data;
};

const main = async () => {
  loadEnv();
  const dataset = await ensureDataset(datasetChoice(process.argv.slice(2)));
  const data = readCatalog(dataset);
  console.log(
    `${describe(dataset)}: ${data.products.length} sản phẩm, ${data.variants.length} biến thể, ` +
      `${data.categories.length} danh mục, ${data.brands.length} thương hiệu`,
  );

  const { Client } = require('pg');
  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();
  try {
    const tables = await client.query(
      `SELECT to_regclass('public.products') AS products, to_regclass('public.stock_reservations') AS reservations,
              to_regclass('public.flash_sale_items') AS flash`,
    );
    if (Object.values(tables.rows[0]).some((value) => !value)) {
      throw new Error(
        'Chưa có bảng của catalog. Hãy chạy dịch vụ catalog một lần (npx nx serve catalog) rồi chạy lại.',
      );
    }
    await client.query('BEGIN');
    try {
      const result = await seedCatalog(client, data, console.log);
      await client.query('COMMIT');
      console.log(
        `Xong: ${result.products} sản phẩm thêm / cập nhật; biến thể ${result.variants.inserted} thêm, ` +
          `${result.variants.updated} cập nhật, ${result.variants.removed} xoá; ảnh ${result.images.inserted} thêm, ` +
          `${result.images.removed} xoá; ${result.restocked} sản phẩm đặt lại tồn kho, ${result.repriced} đổi giá.`,
      );
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Nạp dữ liệu thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { checkVariants, duplicateKey, imageRows, orderCategories, readCatalog, seedCatalog };
