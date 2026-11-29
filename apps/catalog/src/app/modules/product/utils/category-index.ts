import {
  CategorySummaryResponseDto,
  CollectionLinkDto,
  CollectionResponseDto,
  CollectionSummaryDto,
} from '@common/interfaces/gateway/product/product.dto';
import { isPlaceholderCategory } from './catalog-slug.util';

export interface CategoryNode {
  id: string;
  parentId: string | null;
  name: string;
  /** Đường dẫn của trang danh mục `/collections/{slug}` (xem catalog-slug.util). */
  slug: string;
  level: number;
  sortOrder: number;
}

/** `/collections/all`: mọi sản phẩm, không lọc danh mục. */
export const ALL_COLLECTION_SLUG = 'all';
const ALL_COLLECTION_NAME = 'Tất cả sản phẩm';
/** Tab "Chăm sóc toàn diện": số tab tối đa, số sản phẩm còn hàng tối thiểu của một tab, và nhánh dụng cụ / phụ kiện bị bỏ. */
const POPULAR_TYPES_LIMIT = 8;
const POPULAR_TYPE_MIN_PRODUCTS = 4;
const TOOL_CATEGORY = /dụng cụ|phụ kiện/i;
/** Trang danh mục, menu, bộ lọc của khách bắt đầu từ cấp 2 (cấp 1 là gốc chung của cả cây). */
const FIRST_COLLECTION_LEVEL = 2;

export interface CategoryTreeNode {
  id: string;
  name: string;
  level: number;
  children: CategoryTreeNode[];
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('vi') === b.trim().toLocaleLowerCase('vi');

const bySortOrder = (a: CategoryNode, b: CategoryNode) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi');

/**
 * Bản chụp cây danh mục trong bộ nhớ (cả cây chỉ khoảng trăm dòng). Dùng để:
 * đổi `category_id` của sản phẩm thành tên các cấp, và đổi tên danh mục frontend gửi lên thành danh sách id cần lọc.
 */
export class CategoryIndex {
  private readonly byId = new Map<string, CategoryNode>();
  private readonly bySlug = new Map<string, CategoryNode>();
  private readonly children = new Map<string, CategoryNode[]>();

  constructor(private readonly nodes: CategoryNode[]) {
    for (const node of nodes) {
      this.byId.set(node.id, node);
      if (node.slug) this.bySlug.set(node.slug, node);
      if (node.parentId !== null) {
        const siblings = this.children.get(node.parentId) ?? [];
        siblings.push(node);
        this.children.set(node.parentId, siblings);
      }
    }
  }

  /** Tên các cấp từ cấp 1 tới danh mục `id`; rỗng khi không có danh mục đó. */
  chainOf(id: string | null): string[] {
    return this.nodesOf(id).map((node) => node.name);
  }

  /** Slug các cấp từ cấp 1 tới danh mục `id`, cùng thứ tự với `chainOf` (frontend dựng link breadcrumb). */
  slugChainOf(id: string | null): string[] {
    return this.nodesOf(id).map((node) => node.slug);
  }

  private nodesOf(id: string | null): CategoryNode[] {
    const chain: CategoryNode[] = [];
    const seen = new Set<string>();
    let current = id === null ? undefined : this.byId.get(id);

    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.unshift(current);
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
    return this.withDescendants(roots);
  }

  /**
   * Id của danh mục có slug `slug` và mọi danh mục con của nó (lọc `?collection=`). `undefined` với `all` (không lọc);
   * mảng rỗng khi không có danh mục đó.
   */
  idsUnderSlug(slug: string): string[] | undefined {
    const key = slug.trim().toLowerCase();
    if (key === ALL_COLLECTION_SLUG) return undefined;
    const node = this.bySlug.get(key);
    return node ? this.withDescendants([node]) : [];
  }

  private withDescendants(roots: CategoryNode[]): string[] {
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
          .filter((type) => !isPlaceholderCategory(type.name))
          .map((type) => type.name);
        if (types.length > 0) typesBySubcategory[category.name][subcategory.name] = types;
      }
    }

    return {
      categories: level2.map((category) => category.name),
      subcategories: [...subcategories].sort((a, b) => a.localeCompare(b, 'vi')),
      subcategoriesByCategory,
      typesBySubcategory,
      collections: this.collections(level2),
    };
  }

  /**
   * Mọi trang danh mục (cấp 2–4, bỏ cấp 4 giữ chỗ) theo thứ tự cây: cha đứng trước con. Frontend đổi tên danh mục ở
   * menu, bộ lọc, link cũ `?category=&subcategory=` sang slug bằng danh sách này. Cấp 2 có `parent_slug` = null.
   */
  private collections(level2: CategoryNode[]): CollectionSummaryDto[] {
    const result: CollectionSummaryDto[] = [];
    const visit = (node: CategoryNode, parentSlug: string | null, seen: Set<string>) => {
      result.push({ slug: node.slug, name: node.name, level: node.level, parent_slug: parentSlug });
      for (const child of this.visibleChildren(node)) {
        if (!seen.has(child.id)) visit(child, node.slug, new Set(seen).add(child.id));
      }
    };
    level2.forEach((node) => visit(node, null, new Set([node.id])));
    return result;
  }

  /**
   * Trang danh mục `/collections/{slug}`: tên, đường dẫn từ cấp 2 tới chính nó (gồm cả nó) và các danh mục con trực
   * tiếp (bỏ giữ chỗ). `all` là trang tất cả sản phẩm, danh mục con là các danh mục cấp 2. `null` khi không có slug đó.
   */
  collection(slug: string): Omit<CollectionResponseDto, 'popular_types'> | null {
    const key = slug.trim().toLowerCase();
    const link = (node: CategoryNode): CollectionLinkDto => ({ name: node.name, slug: node.slug });

    if (key === ALL_COLLECTION_SLUG) {
      return {
        slug: ALL_COLLECTION_SLUG,
        name: ALL_COLLECTION_NAME,
        level: 0,
        breadcrumb: [],
        children: this.nodes
          .filter((node) => node.level === FIRST_COLLECTION_LEVEL)
          .sort(bySortOrder)
          .map(link),
      };
    }

    const node = this.bySlug.get(key);
    if (!node) return null;
    const trail = this.nodesOf(node.id).filter((item) => item.level >= FIRST_COLLECTION_LEVEL || item.id === node.id);
    return {
      slug: node.slug,
      name: node.name,
      level: node.level,
      breadcrumb: trail.map(link),
      children: this.visibleChildren(node).map(link),
    };
  }

  /**
   * Loại sản phẩm bán chạy nhất bên dưới một danh mục (tab "Chăm sóc toàn diện"): ứng viên là danh mục cấp 4 thật, hoặc
   * danh mục cấp 3 chỉ có mục giữ chỗ; bỏ nhánh dụng cụ / phụ kiện; xếp theo tổng số đã bán của sản phẩm còn hàng.
   * `all` hoặc danh mục cấp 4 thì không có tab.
   */
  popularTypes(
    slug: string,
    sales: Map<string, { products: number; sold: number }>,
    limit = POPULAR_TYPES_LIMIT,
  ): CollectionLinkDto[] {
    const root = this.bySlug.get(slug.trim().toLowerCase());
    if (!root || root.level >= 4) return [];

    const totals = (node: CategoryNode) => {
      let products = 0;
      let sold = 0;
      const stack = [node];
      const seen = new Set<string>();
      while (stack.length > 0) {
        const current = stack.pop() as CategoryNode;
        if (seen.has(current.id)) continue;
        seen.add(current.id);
        const own = sales.get(current.id);
        if (own) {
          products += own.products;
          sold += own.sold;
        }
        stack.push(...(this.children.get(current.id) ?? []));
      }
      return { products, sold };
    };

    const candidates: CategoryNode[] = [];
    const collect = (node: CategoryNode) => {
      if (TOOL_CATEGORY.test(node.name)) return;
      const visible = this.visibleChildren(node);
      if (node.level >= 3 && node !== root && (node.level === 4 || visible.length === 0)) {
        candidates.push(node);
        return;
      }
      if (node.level === 3 && visible.length === 0) {
        candidates.push(node);
        return;
      }
      visible.forEach(collect);
    };
    collect(root);

    return candidates
      .map((node) => ({ node, ...totals(node) }))
      .filter((item) => item.products >= POPULAR_TYPE_MIN_PRODUCTS)
      .sort((a, b) => b.sold - a.sold || bySortOrder(a.node, b.node))
      .slice(0, limit)
      .map(({ node }) => ({ name: node.name, slug: node.slug }));
  }

  private visibleChildren(node: CategoryNode): CategoryNode[] {
    return [...(this.children.get(node.id) ?? [])]
      .filter((child) => !isPlaceholderCategory(child.name))
      .sort(bySortOrder);
  }
}
