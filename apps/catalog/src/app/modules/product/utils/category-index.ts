import { CategorySummaryResponseDto } from '@common/interfaces/gateway/product/product.dto';

export interface CategoryNode {
  id: string;
  parentId: string | null;
  name: string;
  level: number;
  sortOrder: number;
}

export interface CategoryTreeNode {
  id: string;
  name: string;
  level: number;
  children: CategoryTreeNode[];
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi');

const bySortOrder = (a: CategoryNode, b: CategoryNode) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi');

/** Cấp 4 giữ chỗ khi nạp dữ liệu (sản phẩm chưa có loại cụ thể): không đưa lên menu, bộ lọc của khách. */
const PLACEHOLDER_TYPE = 'Chưa phân loại';

/**
 * Bản chụp cây danh mục trong bộ nhớ (cả cây chỉ khoảng trăm dòng). Dùng để:
 * đổi `category_id` của sản phẩm thành tên các cấp, và đổi tên danh mục frontend gửi lên thành danh sách id cần lọc.
 */
export class CategoryIndex {
  private readonly byId = new Map<string, CategoryNode>();
  private readonly children = new Map<string, CategoryNode[]>();

  constructor(private readonly nodes: CategoryNode[]) {
    for (const node of nodes) {
      this.byId.set(node.id, node);
      if (node.parentId !== null) {
        const siblings = this.children.get(node.parentId) ?? [];
        siblings.push(node);
        this.children.set(node.parentId, siblings);
      }
    }
  }

  /** Tên các cấp từ cấp 1 tới danh mục `id`; rỗng khi không có danh mục đó. */
  chainOf(id: string | null): string[] {
    const chain: string[] = [];
    const seen = new Set<string>();
    let current = id === null ? undefined : this.byId.get(id);

    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.unshift(current.name);
      current = current.parentId === null ? undefined : this.byId.get(current.parentId);
    }
    return chain;
  }

  /**
   * Id của mọi danh mục tên `name` ở các cấp `levels`, cùng toàn bộ danh mục con của chúng.
   * `within` (nếu có) giới hạn kết quả trong một tập id cho trước, ví dụ các danh mục dưới danh mục cha đã chọn.
   */
  idsUnder(name: string, levels: number[], within?: string[]): string[] {
    const scope = within ? new Set(within) : undefined;
    const roots = this.nodes.filter(
      (node) => levels.includes(node.level) && sameName(node.name, name) && (!scope || scope.has(node.id)),
    );

    const result = new Set<string>();
    const stack = [...roots];
    while (stack.length > 0) {
      const node = stack.pop() as CategoryNode;
      if (result.has(node.id)) continue;
      result.add(node.id);
      stack.push(...(this.children.get(node.id) ?? []));
    }
    return [...result];
  }

  /** Cả cây danh mục từ cấp 1, cho ô chọn danh mục của form quản trị. */
  tree(): CategoryTreeNode[] {
    const build = (node: CategoryNode, seen: Set<string>): CategoryTreeNode => ({
      id: node.id,
      name: node.name,
      level: node.level,
      children: [...(this.children.get(node.id) ?? [])]
        .filter((child) => !seen.has(child.id))
        .sort(bySortOrder)
        .map((child) => build(child, new Set(seen).add(child.id))),
    });

    return this.nodes
      .filter((node) => node.parentId === null || !this.byId.has(node.parentId))
      .sort(bySortOrder)
      .map((root) => build(root, new Set([root.id])));
  }

  /** `ancestorId` có nằm trên đường từ cấp 1 tới danh mục `id` không (tính cả chính nó). */
  isAncestorOrSelf(ancestorId: string, id: string | null): boolean {
    const seen = new Set<string>();
    let current = id === null ? undefined : this.byId.get(id);
    while (current && !seen.has(current.id)) {
      if (current.id === ancestorId) return true;
      seen.add(current.id);
      current = current.parentId === null ? undefined : this.byId.get(current.parentId);
    }
    return false;
  }

  /**
   * Đi theo tên các cấp danh mục mà form quản trị gửi (có thể bỏ sót cấp ở giữa, ví dụ chỉ có cấp 2 và cấp 4).
   * Trả danh mục sâu nhất tìm được và các tên còn lại chưa có trong cây, theo thứ tự cần tạo bên dưới nó.
   * Mỗi tên được tìm trong toàn bộ con cháu của danh mục vừa tìm được, ưu tiên danh mục gần nhất.
   */
  resolvePath(names: string[]): { node: CategoryNode | null; missing: string[] } {
    let node: CategoryNode | null = null;

    for (let position = 0; position < names.length; position += 1) {
      const found = this.findNearest(node, names[position]);
      if (!found) return { node, missing: names.slice(position) };
      node = found;
    }
    return { node, missing: [] };
  }

  /** Duyệt theo chiều rộng từ `from` (hoặc từ các danh mục cấp 1 khi `from` rỗng) nên danh mục nông hơn được chọn trước. */
  private findNearest(from: CategoryNode | null, name: string): CategoryNode | undefined {
    let layer = from
      ? [...(this.children.get(from.id) ?? [])]
      : this.nodes.filter((node) => node.parentId === null || !this.byId.has(node.parentId));
    const seen = new Set<string>();

    while (layer.length > 0) {
      const match = [...layer].sort(bySortOrder).find((node) => sameName(node.name, name));
      if (match) return match;
      layer.forEach((node) => seen.add(node.id));
      layer = layer.flatMap((node) => this.children.get(node.id) ?? []).filter((node) => !seen.has(node.id));
    }
    return undefined;
  }

  /**
   * Dữ liệu cho menu và bộ lọc của frontend: danh mục = cấp 2, danh mục con = cấp 3, loại sản phẩm = cấp 4
   * (bỏ cấp 4 giữ chỗ "Chưa phân loại"; danh mục con không còn loại nào thì không có khoá trong `typesBySubcategory`).
   */
  summary(): CategorySummaryResponseDto {
    const level2 = this.nodes.filter((node) => node.level === 2).sort(bySortOrder);
    const subcategoriesByCategory: Record<string, string[]> = {};
    const typesBySubcategory: Record<string, Record<string, string[]>> = {};
    const subcategories = new Set<string>();
    const childrenOf = (node: CategoryNode) => [...(this.children.get(node.id) ?? [])].sort(bySortOrder);

    for (const category of level2) {
      const level3 = childrenOf(category);
      subcategoriesByCategory[category.name] = level3.map((child) => child.name);
      typesBySubcategory[category.name] = {};
      for (const subcategory of level3) {
        subcategories.add(subcategory.name);
        const types = childrenOf(subcategory)
          .filter((type) => !sameName(type.name, PLACEHOLDER_TYPE))
          .map((type) => type.name);
        if (types.length > 0) typesBySubcategory[category.name][subcategory.name] = types;
      }
    }

    return {
      categories: level2.map((category) => category.name),
      subcategories: [...subcategories].sort((a, b) => a.localeCompare(b, 'vi')),
      subcategoriesByCategory,
      typesBySubcategory,
    };
  }
}
