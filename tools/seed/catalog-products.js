/**
 * Nạp dữ liệu sản phẩm ban đầu cho catalog_db từ bộ dữ liệu của smart-cosmetics-chatbot, để hai bên dùng cùng mã SP.
 *
 * Chạy:  npx nx run catalog:seed
 * hoặc:  node tools/seed/catalog-products.js [thư mục chứa products.xlsx và variants.json]
 *
 * Yêu cầu: PostgreSQL đang chạy và dịch vụ catalog đã khởi động ít nhất một lần (để tạo bảng).
 * Chạy lại nhiều lần không sinh dữ liệu trùng: mọi thứ ghi theo kiểu "có thì cập nhật, chưa có thì thêm".
 *
 * Biến thể là đơn vị bán: tồn kho sản phẩm = tổng tồn kho các biến thể. Chạy lại giữ nguyên khoá chính và tồn kho của
 * biến thể đã có (giỏ, đơn, flash sale, bản ghi giữ hàng trỏ tới khoá này), chỉ cập nhật giá, sku, ảnh theo tên biến thể;
 * biến thể mới thì thêm; biến thể không còn trong tệp nguồn thì xoá nếu chưa có đơn hay flash sale nào trỏ tới.
 */
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { Client } = require('pg');
const { assignCategorySlugs, assignProductSlugs, slugify } = require('./slug-rules');
const { cleanStoreText } = require('./rebrand');
const { duplicateKey } = require('./variants-sellable');

/** Khoá so tên biến thể trong SQL, cùng quy tắc với `duplicateKey` (chữ thường, chỉ giữ chữ và số). */
const TITLE_KEY = (alias) => `regexp_replace(lower(${alias}.title), '[^[:alnum:]]+', '', 'g')`;

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_SEED_DIR = path.resolve(ROOT, '..', 'smart-cosmetics-chatbot', 'data', 'seed');
const CHUNK = 500;

// ---------- hàm thuần ----------

/** Giống `clean_text` của chatbot: chuẩn hoá NFC, gộp khoảng trắng; rỗng thì trả null. */
const cleanText = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
  return text || null;
};

const toInt = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(number) ? Math.round(number) : null;
};

/**
 * Tổng tồn kho các biến thể theo `source_product_id` (chỉ biến thể có tên, giống lúc nạp); số âm tính là 0. Sản phẩm có
 * biến thể thì tồn kho sản phẩm là con số này.
 */
const variantStockBySource = (variants) => {
  const totals = new Map();
  for (const variant of variants ?? []) {
    if (!cleanText(variant?.variant_title)) continue;
    const key = String(variant.source_product_id);
    totals.set(key, (totals.get(key) ?? 0) + Math.max(0, toInt(variant.inventory_quantity) ?? 0));
  }
  return totals;
};

/**
 * Số đã bán, điểm và số lượt đánh giá có từ trước khi bán trên web (cột sold_count, rating, review_count của tệp nguồn):
 * [imported_sold_count, imported_rating_avg, imported_review_count]. Điểm ngoài khoảng 1–5 hoặc không có lượt đánh giá
 * thì coi như chưa có đánh giá.
 */
const importedStats = (row) => {
  const sold = Math.max(toInt(row.sold_count) ?? 0, 0);
  const count = Math.max(toInt(row.review_count) ?? 0, 0);
  const rating = Number(row.rating);
  const valid = count > 0 && Number.isFinite(rating) && rating >= 1 && rating <= 5;
  return [sold, valid ? Math.round(rating * 100) / 100 : 0, valid ? count : 0];
};

const toBool = (value) => value === true || String(value).toLowerCase() === 'true' || value === 1 || value === '1';

const cellValue = (cell) => {
  const value = cell.value;
  if (value && typeof value === 'object') {
    if (value.text !== undefined) return value.text;
    if (value.result !== undefined) return value.result;
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
  }
  return value;
};

/**
 * Cấp mã SP đúng theo quy tắc của chatbot (`seeding/products.py`): bỏ dòng thiếu tên, bỏ trùng theo tên
 * (giữ dòng đầu), đánh số SP000001 theo thứ tự xuất hiện.
 */
const assignCodes = (rows) => {
  const seen = new Set();
  const products = [];
  for (const row of rows) {
    const name = cleanText(row.product_name_vn);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    products.push({ ...row, product_name_vn: name, code: `SP${String(products.length + 1).padStart(6, '0')}` });
  }
  return products;
};

/**
 * Sửa phân loại của tệp nguồn cho đúng nghiệp vụ, trước khi dựng cây danh mục. Tệp nguồn xếp mặt nạ đất sét / bùn chung
 * với mặt nạ rửa thường; cửa hàng tách riêng loại "Mặt Nạ Đất Sét" (giống các trang mỹ phẩm) để khách lọc đúng công dụng.
 * Quản trị đổi danh mục sau đó bằng trang quản trị; quy tắc này chỉ giúp nạp lại dữ liệu mẫu vẫn ra cùng kết quả.
 */
const CATEGORY_RULES = [{ level: 4, from: 'Mặt Nạ Rửa', to: 'Mặt Nạ Đất Sét', name: /đất sét|clay|\bbùn\b|\bmud\b/i }];

/** Các cột chữ của tệp nguồn có thể nhắc tên cửa hàng nguồn (Lam Thảo Cosmetics). */
const REBRAND_FIELDS = [
  'product_name_vn',
  'product_name_en',
  'description',
  'benefits',
  'highlights',
  'usage_instructions',
];

/**
 * Đổi tên cửa hàng nguồn thành tên cửa hàng này và bỏ thông tin liên hệ của cửa hàng nguồn (hotline, địa chỉ chi nhánh,
 * lời mời fanpage) trong các cột chữ (`cleanStoreText` ở `rebrand.js`). Chạy SAU `assignCodes`:
 * mã SP được cấp theo tên gốc giống chatbot, đổi tên trước có thể làm hai tên trùng nhau và lệch mã.
 */
const rebrandRow = (row) => {
  const next = { ...row };
  for (const field of REBRAND_FIELDS) {
    if (typeof next[field] === 'string') next[field] = cleanStoreText(next[field]);
  }
  return next;
};

const applyCategoryRules = (products) =>
  products.map((row) => {
    const rule = CATEGORY_RULES.find(
      (item) =>
        cleanText(row[`category_level_${item.level}`]) === item.from && item.name.test(row.product_name_vn ?? ''),
    );
    return rule ? { ...row, [`category_level_${rule.level}`]: rule.to } : row;
  });

/**
 * Dựng cây danh mục (tối đa 4 cấp) từ các cột category_level_1..4 của từng sản phẩm.
 * Danh mục được nhận diện bằng CẢ ĐƯỜNG DẪN TÊN (có dấu), không phải bằng slug: "Trang Điểm Mặt" và "Trang Điểm Mắt"
 * bỏ dấu ra cùng một slug nhưng là hai danh mục khác nhau. Slug theo quy tắc chung (slug-rules.js): `slugify(tên)`,
 * "Chưa phân loại" ghép slug cha, trùng thì -2, -3…, đúng như lệnh chuyển slug (slugs.js) tính trên database.
 *
 * @returns categories: danh sách danh mục theo thứ tự xuất hiện; leafKeys[i]: khoá danh mục sâu nhất của sản phẩm thứ i
 */
const buildCategoryTree = (rows) => {
  const byKey = new Map();

  const leafKeys = rows.map((row) => {
    const names = [row.category_level_1, row.category_level_2, row.category_level_3, row.category_level_4].map(
      cleanText,
    );
    let parent = null;
    for (let level = 1; level <= names.length; level += 1) {
      const name = names[level - 1];
      if (!name) break;

      const key = parent ? `${parent.key} > ${name}` : name;
      let category = byKey.get(key);
      if (!category) {
        category = { key, name, level, parentKey: parent ? parent.key : null, slug: null, sortOrder: byKey.size };
        byKey.set(key, category);
      }
      parent = category;
    }
    return parent ? parent.key : null;
  });

  const categories = [...byKey.values()];
  const slugs = assignCategorySlugs(categories);
  categories.forEach((category) => {
    category.slug = slugs.get(category.key);
  });
  return { categories, leafKeys };
};

// ---------- đọc tệp ----------

const readProducts = async (file) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = workbook.worksheets[0];

  const header = [];
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, column) => {
    header[column] = String(cellValue(cell) ?? '').trim();
  });

  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const record = {};
    header.forEach((name, column) => {
      if (name) record[name] = cellValue(row.getCell(column)) ?? null;
    });
    rows.push(record);
  });
  return rows;
};

// ---------- ghi database ----------

const insertRows = async (client, table, columns, rows, suffix = '') => {
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    const values = [];
    const placeholders = chunk.map((row, rowIndex) => {
      row.forEach((value) => values.push(value));
      return `(${columns.map((_, columnIndex) => `$${rowIndex * columns.length + columnIndex + 1}`).join(', ')})`;
    });
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders.join(', ')} ${suffix}`,
      values,
    );
  }
};

const idMap = async (client, table, key) => {
  const result = await client.query(`SELECT id, ${key} AS key FROM ${table}`);
  return new Map(result.rows.map((row) => [row.key, row.id]));
};

const main = async () => {
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }

  const seedDir = path.resolve(process.argv[2] || process.env.CATALOG_SEED_DIR || DEFAULT_SEED_DIR);
  const productsFile = path.join(seedDir, 'products.xlsx');
  const variantsFile = path.join(seedDir, 'variants.json');
  if (!fs.existsSync(productsFile)) throw new Error(`Không thấy ${productsFile}`);

  const products = applyCategoryRules(assignCodes(await readProducts(productsFile))).map(rebrandRow);
  const variants = fs.existsSync(variantsFile) ? JSON.parse(fs.readFileSync(variantsFile, 'utf8')) : [];
  console.log(`Đọc được ${products.length} sản phẩm, ${variants.length} biến thể từ ${seedDir}`);

  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();

  try {
    await client.query('BEGIN');

    // 1. Loại da: một ô có thể chứa nhiều loại, cách nhau bằng dấu phẩy.
    const skinTypesOf = (row) =>
      (cleanText(row.skin_type) || '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
    const skinTypeNames = [...new Set(products.flatMap(skinTypesOf))];
    await insertRows(
      client,
      'skin_types',
      ['name'],
      skinTypeNames.map((name) => [name]),
      'ON CONFLICT (name) DO NOTHING',
    );
    const skinTypeIds = await idMap(client, 'skin_types', 'name');

    // 2. Thương hiệu.
    const brandRows = new Map();
    for (const row of products) {
      const name = cleanText(row.brand);
      if (name && !brandRows.has(name))
        brandRows.set(name, [name, slugify(name) || `brand-${brandRows.size + 1}`, cleanText(row.origin)]);
    }
    const usedBrandSlugs = new Set();
    for (const brand of brandRows.values()) {
      let slug = brand[1];
      for (let n = 2; usedBrandSlugs.has(slug); n += 1) slug = `${brand[1]}-${n}`;
      usedBrandSlugs.add(slug);
      brand[1] = slug;
    }
    await insertRows(
      client,
      'brands',
      ['name', 'slug', 'origin_country'],
      [...brandRows.values()],
      'ON CONFLICT (name) DO NOTHING',
    );
    const brandIds = await idMap(client, 'brands', 'name');

    // 3. Danh mục. Ghi từng cấp một để cấp con tìm được id của cấp cha.
    const { categories, leafKeys } = buildCategoryTree(products);
    const slugByKey = new Map(categories.map((category) => [category.key, category.slug]));
    for (let level = 1; level <= 4; level += 1) {
      const known = await idMap(client, 'categories', 'slug');
      const rows = categories
        .filter((category) => category.level === level)
        .map((category) => [
          known.get(slugByKey.get(category.parentKey)) ?? null,
          category.name,
          category.slug,
          level,
          category.sortOrder,
        ]);
      await insertRows(
        client,
        'categories',
        ['parent_id', 'name', 'slug', 'level', 'sort_order'],
        rows,
        'ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, parent_id = EXCLUDED.parent_id, level = EXCLUDED.level, sort_order = EXCLUDED.sort_order',
      );
    }
    const categoryIds = await idMap(client, 'categories', 'slug');

    // 4. Sản phẩm.
    const productColumns = [
      'code',
      'name',
      'name_en',
      'slug',
      'brand_id',
      'category_id',
      'sale_price',
      'original_price',
      'stock_quantity',
      'sold_count',
      'rating_avg',
      'review_count',
      'imported_sold_count',
      'imported_rating_avg',
      'imported_review_count',
      'volume',
      'origin',
      'benefits',
      'short_description',
      'description',
      'ingredients',
      'usage_instructions',
      'is_active',
    ];
    // Slug theo quy tắc chung (slug-rules.js): slugify(tên), trùng thì -2, -3… theo thứ tự mã SP.
    const productSlugs = assignProductSlugs(products.map((row) => ({ code: row.code, name: row.product_name_vn })));
    const stockBySource = variantStockBySource(variants);
    const productRows = products.map((row, index) => [
      row.code,
      row.product_name_vn,
      cleanText(row.product_name_en),
      productSlugs.get(row.code),
      brandIds.get(cleanText(row.brand)) ?? null,
      categoryIds.get(slugByKey.get(leafKeys[index])) ?? null,
      toInt(row.sale_price) ?? 0,
      toInt(row.original_price),
      // Sản phẩm có biến thể: tổng tồn kho biến thể (chỉ dùng khi thêm mới; chạy lại thì bước 5 tính lại từ database).
      stockBySource.get(String(row.source_product_id)) ?? toInt(row.stock_quantity) ?? 0,
      toInt(row.sold_count) ?? 0,
      ...importedStats(row).slice(1),
      ...importedStats(row),
      cleanText(row.volume),
      cleanText(row.origin),
      cleanText(row.benefits),
      cleanText(row.highlights),
      row.description ? String(row.description).trim() : null,
      row.full_ingredients ? String(row.full_ingredients).trim() : cleanText(row.main_ingredients),
      row.usage_instructions ? String(row.usage_instructions).trim() : null,
      row.is_active === null ? true : toBool(row.is_active),
    ]);
    // Khi chạy lại, không ghi đè các số do hệ thống tự duy trì (tồn kho, đã bán, đánh giá).
    const KEEP_ON_RERUN = ['code', 'stock_quantity', 'sold_count', 'rating_avg', 'review_count'];
    const updates = productColumns
      .filter((column) => !KEEP_ON_RERUN.includes(column))
      .map((column) => `${column} = EXCLUDED.${column}`);
    await insertRows(
      client,
      'products',
      productColumns,
      productRows,
      `ON CONFLICT (code) DO UPDATE SET ${updates.join(', ')}, updated_at = now()`,
    );
    const productIds = await idMap(client, 'products', 'code');
    const seededIds = products.map((row) => productIds.get(row.code));

    // 5. Loại da, ảnh, biến thể của các sản phẩm vừa nạp: xoá phần cũ rồi ghi lại. Ảnh có public_id (đã tải lên
    //    R2 qua trang quản trị) được giữ nguyên.
    await client.query('DELETE FROM product_skin_types WHERE product_id = ANY($1::bigint[])', [seededIds]);
    await client.query('DELETE FROM product_images WHERE product_id = ANY($1::bigint[]) AND public_id IS NULL', [
      seededIds,
    ]);

    const skinTypeLinks = products.flatMap((row) =>
      [...new Set(skinTypesOf(row))].map((name) => [productIds.get(row.code), skinTypeIds.get(name)]),
    );
    await insertRows(client, 'product_skin_types', ['product_id', 'skin_type_id'], skinTypeLinks);

    const imageRows = products.flatMap((row) => {
      const urls = (row.image_urls ? String(row.image_urls).split('|') : [row.image_url])
        .map((url) => (url ? String(url).trim() : ''))
        .filter(Boolean);
      return [...new Set(urls)].map((url, index) => [productIds.get(row.code), url, index, index === 0]);
    });
    await insertRows(client, 'product_images', ['product_id', 'url', 'sort_order', 'is_primary'], imageRows);

    const productIdBySource = new Map(
      products
        .filter((row) => row.source_product_id)
        .map((row) => [String(row.source_product_id), productIds.get(row.code)]),
    );
    const variantRows = variants
      .filter((variant) => productIdBySource.has(String(variant.source_product_id)) && cleanText(variant.variant_title))
      .map((variant) => [
        productIdBySource.get(String(variant.source_product_id)),
        cleanText(variant.variant_title).slice(0, 255),
        cleanText(variant.sku),
        toInt(variant.sale_price),
        toInt(variant.original_price),
        Math.max(0, toInt(variant.inventory_quantity) ?? 0),
        cleanText(variant.image_url),
      ])
      // Một sản phẩm không có hai biến thể trùng tên (bỏ qua hoa thường, khoảng trắng, dấu câu; chỉ mục
      // UQ_product_variants_product_title, tools/seed/variants-sellable.js): dữ liệu nguồn trùng thì giữ dòng đầu.
      .filter(
        (row, index, rows) =>
          rows.findIndex((other) => other[0] === row[0] && duplicateKey(other[1]) === duplicateKey(row[1])) === index,
      );
    // Ghép theo (sản phẩm, tên biến thể) để giữ khoá chính và tồn kho của biến thể đã có.
    await client.query(
      `CREATE TEMP TABLE seed_variants (product_id bigint, title varchar(255), sku varchar(80), sale_price int,
         original_price int, stock_quantity int, image_url varchar(1000)) ON COMMIT DROP`,
    );
    await insertRows(
      client,
      'seed_variants',
      ['product_id', 'title', 'sku', 'sale_price', 'original_price', 'stock_quantity', 'image_url'],
      variantRows,
    );
    const updatedVariants = await client.query(
      `UPDATE product_variants v
          SET sku = s.sku, sale_price = s.sale_price, original_price = s.original_price, image_url = s.image_url,
              updated_at = now()
         FROM seed_variants s
        WHERE v.product_id = s.product_id AND ${TITLE_KEY('v')} = ${TITLE_KEY('s')}
          AND (v.sku, v.sale_price, v.original_price, v.image_url) IS DISTINCT FROM (s.sku, s.sale_price, s.original_price, s.image_url)`,
    );
    const insertedVariants = await client.query(
      `INSERT INTO product_variants (product_id, title, sku, sale_price, original_price, stock_quantity, image_url)
       SELECT s.product_id, s.title, s.sku, s.sale_price, s.original_price, s.stock_quantity, s.image_url
         FROM seed_variants s
        WHERE NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = s.product_id
                             AND ${TITLE_KEY('v')} = ${TITLE_KEY('s')})`,
    );
    // Cột variant_id có từ khi bán theo biến thể; database cũ chưa khởi động catalog bản mới thì chưa có.
    const referenceColumns = (
      await client.query(
        `SELECT table_name FROM information_schema.columns
          WHERE column_name = 'variant_id' AND table_name IN ('stock_reservations', 'flash_sale_items')`,
      )
    ).rows.map((row) => row.table_name);
    const notReferenced = referenceColumns
      .map((table) => `AND NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.variant_id = v.id)`)
      .join(' ');
    const removedVariants = await client.query(
      `DELETE FROM product_variants v
        WHERE v.product_id = ANY($1::bigint[])
          AND NOT EXISTS (SELECT 1 FROM seed_variants s WHERE s.product_id = v.product_id
                           AND ${TITLE_KEY('s')} = ${TITLE_KEY('v')})
          ${notReferenced}`,
      [seededIds],
    );
    // Tồn kho sản phẩm = tổng tồn kho biến thể (biến thể là nơi giữ tồn kho thật).
    const restocked = await client.query(
      `UPDATE products p SET stock_quantity = t.total, updated_at = now()
         FROM (SELECT product_id, sum(stock_quantity)::int AS total FROM product_variants
                WHERE product_id = ANY($1::bigint[]) GROUP BY product_id) t
        WHERE p.id = t.product_id AND p.stock_quantity <> t.total`,
      [seededIds],
    );
    console.log(
      `Biến thể: ${insertedVariants.rowCount} thêm, ${updatedVariants.rowCount} cập nhật giá/sku/ảnh, ` +
        `${removedVariants.rowCount} xoá; ${restocked.rowCount} sản phẩm đặt lại tồn kho = tổng biến thể.`,
    );

    await client.query('COMMIT');
    console.log(
      `Xong: ${productRows.length} sản phẩm, ${brandRows.size} thương hiệu, ${categories.length} danh mục, ` +
        `${skinTypeNames.length} loại da, ${imageRows.length} ảnh, ${variantRows.length} biến thể.`,
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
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

module.exports = {
  applyCategoryRules,
  assignCodes,
  buildCategoryTree,
  cleanText,
  importedStats,
  readProducts,
  variantStockBySource,
  rebrandRow,
  slugify,
  DEFAULT_SEED_DIR,
};
