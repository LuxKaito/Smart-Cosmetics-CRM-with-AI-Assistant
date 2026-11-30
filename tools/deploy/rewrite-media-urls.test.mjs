// node --test tools/deploy/rewrite-media-urls.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boundaryPattern,
  buildUpdateSql,
  columnKind,
  escapeReplacement,
  parseArgs,
  parseEnv,
  selectDatabases,
} from './rewrite-media-urls.mjs';

const FROM = 'http://localhost:3300';

/** Mẫu của PostgreSQL (ARE) ở đây chỉ dùng cú pháp mà RegExp của JavaScript hiểu giống hệt. */
const replaceLikePostgres = (text, from, to) => text.replace(new RegExp(boundaryPattern(from), 'g'), () => to);

test('parseArgs: bỏ dấu / cuối, đọc cờ', () => {
  const options = parseArgs([
    '--from',
    `${FROM}/`,
    '--to',
    'https://luxberry.id.vn/',
    '--dry-run',
    '--db',
    'catalog,order',
  ]);
  assert.deepEqual(options, {
    from: FROM,
    to: 'https://luxberry.id.vn',
    dryRun: true,
    only: ['catalog', 'order'],
    withChatbot: false,
  });
});

test('parseArgs: thiếu tham số, trùng giá trị, database lạ đều báo lỗi', () => {
  assert.throws(() => parseArgs(['--from', FROM]));
  assert.throws(() => parseArgs(['--from', '--to', 'https://a']));
  assert.throws(() => parseArgs(['--from', FROM, '--to', `${FROM}/`]));
  assert.throws(() => parseArgs(['--from', FROM, '--to', 'https://a', '--db', 'keycloak']));
});

test('selectDatabases: mặc định bốn database dịch vụ, chatbot chỉ khi yêu cầu', () => {
  const names = (options) => selectDatabases(options).map((database) => database.name);
  assert.deepEqual(names({ only: [], withChatbot: false }), ['catalog', 'order', 'user-access', 'booking']);
  assert.deepEqual(names({ only: [], withChatbot: true }), ['catalog', 'order', 'user-access', 'booking', 'chatbot']);
  assert.deepEqual(names({ only: ['chatbot'], withChatbot: false }), ['chatbot']);
});

test('boundaryPattern: đổi mọi lần xuất hiện, kể cả trong HTML và JSON', () => {
  const to = 'https://luxberry.id.vn';
  assert.equal(
    replaceLikePostgres(`${FROM}/api/v1/files/products/a.jpg`, FROM, to),
    'https://luxberry.id.vn/api/v1/files/products/a.jpg',
  );
  assert.equal(
    replaceLikePostgres(`<img src="${FROM}/api/v1/files/x.png"><a href="${FROM}">`, FROM, to),
    '<img src="https://luxberry.id.vn/api/v1/files/x.png"><a href="https://luxberry.id.vn">',
  );
  assert.equal(replaceLikePostgres(`{"url":"${FROM}"}`, FROM, to), '{"url":"https://luxberry.id.vn"}');
});

test('boundaryPattern: không ăn sang cổng hay host dài hơn', () => {
  const to = 'https://luxberry.id.vn';
  assert.equal(replaceLikePostgres('http://localhost:33000/a', FROM, to), 'http://localhost:33000/a');
  assert.equal(replaceLikePostgres('http://a.vn.evil/x', 'http://a.vn', to), 'http://a.vn.evil/x');
  assert.equal(replaceLikePostgres('http://a.vn-test/x', 'http://a.vn', to), 'http://a.vn-test/x');
  // Dấu chấm trong --from là ký tự thường, không phải "ký tự bất kỳ".
  assert.equal(replaceLikePostgres('http://aXvn/x', 'http://a.vn', to), 'http://aXvn/x');
});

test('escapeReplacement: nhân đôi dấu \\ (regexp_replace hiểu \\1, \\&)', () => {
  assert.equal(escapeReplacement('https://a/b'), 'https://a/b');
  assert.equal(escapeReplacement('a\\1'), 'a\\\\1');
});

test('columnKind: chỉ nhận chữ, json và mảng chữ', () => {
  assert.equal(columnKind({ data_type: 'text', udt_name: 'text' }), 'text');
  assert.equal(columnKind({ data_type: 'character varying', udt_name: 'varchar' }), 'text');
  assert.equal(columnKind({ data_type: 'jsonb', udt_name: 'jsonb' }), 'jsonb');
  assert.equal(columnKind({ data_type: 'json', udt_name: 'json' }), 'json');
  assert.equal(columnKind({ data_type: 'ARRAY', udt_name: '_text' }), 'array');
  assert.equal(columnKind({ data_type: 'ARRAY', udt_name: '_int4' }), null);
  assert.equal(columnKind({ data_type: 'integer', udt_name: 'int4' }), null);
});

test('buildUpdateSql: đặt tên trong dấu nháy kép, ép kiểu đúng', () => {
  const column = (extra) => ({ table_schema: 'public', table_name: 'products', column_name: 'image_url', ...extra });
  assert.equal(
    buildUpdateSql(column({ data_type: 'text', udt_name: 'text' })),
    `UPDATE "public"."products" SET "image_url" = regexp_replace("image_url", $1, $2, 'g') WHERE "image_url" ~ $1`,
  );
  const jsonb = buildUpdateSql(column({ data_type: 'jsonb', udt_name: 'jsonb', column_name: 'images' }));
  assert.match(jsonb, /regexp_replace\("images"::text, \$1, \$2, 'g'\)::jsonb WHERE "images"::text ~ \$1$/);
  const array = buildUpdateSql(column({ data_type: 'ARRAY', udt_name: '_varchar', column_name: 'gallery' }));
  assert.match(array, /unnest\("gallery"\) WITH ORDINALITY/);
  assert.match(array, /::character varying\[\] WHERE array_to_string\("gallery", ' '\) ~ \$1$/);
  assert.match(buildUpdateSql(column({ data_type: 'text', udt_name: 'text', table_name: 'a"b' })), /"a""b"/);
  assert.throws(() => buildUpdateSql(column({ data_type: 'integer', udt_name: 'int4' })));
});

test('parseEnv: bỏ chú thích cuối dòng và dấu nháy', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nB="x y" # ghi chú\nC=\r\nlower=no\n'), { A: '1', B: 'x y', C: '' });
});
