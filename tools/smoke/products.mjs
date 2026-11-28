// Gọi thử API sản phẩm của BFF với tham số tiếng Việt được mã hoá UTF-8 đúng chuẩn.
const base = `${process.env.BFF_PUBLIC_URL || 'http://localhost:3300'}/api/v1`;

const get = async (path, params = {}) => {
  const url = new URL(base + path);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
};

const cases = [
  ['category', { category: 'Trang Điểm', limit: 2 }],
  ['category + subcategory', { category: 'Trang Điểm', subcategory: 'Trang Điểm Mặt', limit: 2 }],
  ['subcategory cấp 4', { subcategory: 'Sữa Rửa Mặt', limit: 2 }],
  ['subcategory không thuộc category', { category: 'Nước Hoa', subcategory: 'Trang Điểm Mặt', limit: 2 }],
  ['category không tồn tại', { category: 'Không Có', limit: 2 }],
  ['brand', { brand: 'cocoon', limit: 2 }],
  ['search có dấu', { search: 'Sữa rửa mặt', limit: 2 }],
  ['skin_type có dấu', { skin_type: 'Da nhạy cảm', limit: 2 }],
  ['bán chạy', { sort: '-soldCount', limit: 2 }],
  ['trang 2', { page: 2, limit: 2 }],
];

for (const [label, params] of cases) {
  const { status, body } = await get('/products', params);
  const items = body.data.items ?? [];
  console.log(
    `${label}: HTTP ${status}, total=${body.data.pagination?.total}`,
    items.map((p) => `${p._id} [${p.category} > ${p.subcategory} > ${p.category_level_4}] ${p.brand} sold=${p.soldCount}`),
  );
}
