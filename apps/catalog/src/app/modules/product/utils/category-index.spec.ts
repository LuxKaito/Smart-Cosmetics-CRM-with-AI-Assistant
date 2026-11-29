import { CategoryIndex, CategoryNode } from './category-index';

const nodes: CategoryNode[] = [
  { id: '1', parentId: null, name: 'Sức Khỏe - Làm Đẹp', level: 1, sortOrder: 0 },
  { id: '2', parentId: '1', name: 'Trang Điểm', level: 2, sortOrder: 1 },
  { id: '3', parentId: '1', name: 'Chăm Sóc Da Mặt', level: 2, sortOrder: 0 },
  { id: '4', parentId: '2', name: 'Trang Điểm Mặt', level: 3, sortOrder: 0 },
  { id: '5', parentId: '4', name: 'Tạo Khối / Highlight', level: 4, sortOrder: 0 },
  { id: '6', parentId: '3', name: 'Làm Sạch Da', level: 3, sortOrder: 0 },
  { id: '7', parentId: '6', name: 'Chưa phân loại', level: 4, sortOrder: 0 },
  { id: '8', parentId: '4', name: 'Chưa phân loại', level: 4, sortOrder: 1 },
];

describe('CategoryIndex', () => {
  const index = new CategoryIndex(nodes);

  it('trả chuỗi tên từ cấp 1 tới danh mục được hỏi', () => {
    expect(index.chainOf('5')).toEqual(['Sức Khỏe - Làm Đẹp', 'Trang Điểm', 'Trang Điểm Mặt', 'Tạo Khối / Highlight']);
    expect(index.chainOf(null)).toEqual([]);
    expect(index.chainOf('khong-co')).toEqual([]);
  });

  it('tìm danh mục theo tên không phân biệt hoa thường, giới hạn theo cấp, và gom cả danh mục con', () => {
    expect(index.idsUnder('trang điểm', [1, 2]).sort()).toEqual(['2', '4', '5', '8']);
    expect(index.idsUnder('Không tồn tại', [1, 2])).toEqual([]);
  });

  it('khi có danh mục cha thì chỉ lấy danh mục con cùng tên nằm dưới cha đó', () => {
    const underMakeup = index.idsUnder('Trang Điểm', [1, 2]);
    expect(index.idsUnder('Chưa phân loại', [3, 4], underMakeup)).toEqual(['8']);
    expect(index.idsUnder('Chưa phân loại', [3, 4]).sort()).toEqual(['7', '8']);
  });

  it('tóm tắt: danh mục là cấp 2, danh mục con là cấp 3, loại là cấp 4 (bỏ "Chưa phân loại"), theo thứ tự sắp xếp', () => {
    expect(index.summary()).toEqual({
      categories: ['Chăm Sóc Da Mặt', 'Trang Điểm'],
      subcategories: ['Làm Sạch Da', 'Trang Điểm Mặt'],
      subcategoriesByCategory: { 'Chăm Sóc Da Mặt': ['Làm Sạch Da'], 'Trang Điểm': ['Trang Điểm Mặt'] },
      typesBySubcategory: {
        'Chăm Sóc Da Mặt': {},
        'Trang Điểm': { 'Trang Điểm Mặt': ['Tạo Khối / Highlight'] },
      },
    });
  });

  it('lọc theo loại cấp 4 qua tên, trong phạm vi danh mục cha', () => {
    const underMakeup = index.idsUnder('Trang Điểm', [1, 2]);
    expect(index.idsUnder('tạo khối / highlight', [3, 4], underMakeup)).toEqual(['5']);
  });

  describe('resolvePath', () => {
    it('đi theo tên từng cấp, không phân biệt hoa thường', () => {
      expect(index.resolvePath(['sức khỏe - làm đẹp', 'TRANG ĐIỂM', 'Trang Điểm Mặt'])).toEqual({
        node: nodes[3],
        missing: [],
      });
    });

    it('thiếu cấp ở giữa thì tìm trong các danh mục con cháu, lấy danh mục gần nhất', () => {
      expect(index.resolvePath(['Trang Điểm', 'Tạo Khối / Highlight'])).toEqual({ node: nodes[4], missing: [] });
      // "Chưa phân loại" có ở hai nhánh; phải lấy đúng nhánh của danh mục cha đã chọn.
      expect(index.resolvePath(['Chăm Sóc Da Mặt', 'Chưa phân loại'])).toEqual({ node: nodes[6], missing: [] });
    });

    it('trả phần chưa có để bên gọi tạo mới dưới danh mục sâu nhất tìm được', () => {
      expect(index.resolvePath(['Sức Khỏe - Làm Đẹp', 'Trang Điểm', 'Trang Điểm Môi', 'Son Kem'])).toEqual({
        node: nodes[1],
        missing: ['Trang Điểm Môi', 'Son Kem'],
      });
    });

    it('tên đầu tiên không có ở đâu thì cả đường dẫn là danh mục mới từ cấp 1', () => {
      expect(index.resolvePath(['Thiết Bị Làm Đẹp', 'Máy Rửa Mặt'])).toEqual({
        node: null,
        missing: ['Thiết Bị Làm Đẹp', 'Máy Rửa Mặt'],
      });
    });

    it('đường dẫn rỗng thì không có danh mục', () => {
      expect(index.resolvePath([])).toEqual({ node: null, missing: [] });
    });
  });

  it('isAncestorOrSelf: biết một danh mục có nằm trên đường từ gốc tới danh mục khác không', () => {
    expect(index.isAncestorOrSelf('2', '5')).toBe(true);
    expect(index.isAncestorOrSelf('5', '5')).toBe(true);
    expect(index.isAncestorOrSelf('3', '5')).toBe(false);
    expect(index.isAncestorOrSelf('5', '2')).toBe(false);
    expect(index.isAncestorOrSelf('2', null)).toBe(false);
  });

  it('tree: dựng cây từ cấp 1, con xếp theo thứ tự sắp xếp', () => {
    const [root] = index.tree();

    expect(root).toMatchObject({ id: '1', name: 'Sức Khỏe - Làm Đẹp', level: 1 });
    expect(root.children.map((child) => child.name)).toEqual(['Chăm Sóc Da Mặt', 'Trang Điểm']);
    expect(root.children[1].children[0].children.map((child) => child.id)).toEqual(['5', '8']);
  });
});
