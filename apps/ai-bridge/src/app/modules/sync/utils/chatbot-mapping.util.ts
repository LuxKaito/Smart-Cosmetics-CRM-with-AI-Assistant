import { ORDER_STATUS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import {
  CustomerUpdatedEvent,
  OrderEvent,
  OrderEventItem,
  ProductUpsertedEvent,
} from '@common/interfaces/queue/events.interface';

// Bảng ánh xạ dữ liệu của cửa hàng sang các bảng của smart-cosmetics-chatbot (customers, products, orders, order_items).
// Cấu trúc bảng lấy từ migration 0001–0015 của chatbot và đã đối chiếu với database đang chạy.

/** Chatbot chỉ kiểm đúng giá trị này trong mã (lịch sử mua, đồ thị, hạng thành viên); các trạng thái khác chỉ để đọc cho khách. */
export const CHATBOT_STATUS_COMPLETED = 'Hoàn thành';

/**
 * Trạng thái đơn của hệ thống -> giá trị cột orders.status của chatbot.
 * - Bốn giá trị cuối là các giá trị có sẵn trong dữ liệu gốc của chatbot, giữ đúng từng chữ.
 * - Ba trạng thái trước khi giao là trạng thái mới của hệ thống. Cột status là văn bản tự do và chatbot đọc nguyên
 *   văn cho khách, nên dùng nhãn tiếng Việt đúng nghĩa thay vì ép vào "Đang giao" (sai sự thật với khách).
 *   Không trạng thái nào trong số này được phép là "Hoàn thành".
 * - null: trạng thái nội bộ của saga đặt hàng, không ghi sang chatbot.
 */
export const CHATBOT_ORDER_STATUS: Record<ORDER_STATUS, string | null> = {
  [ORDER_STATUS.INITIALIZING]: null,
  [ORDER_STATUS.ABORTED]: null,
  [ORDER_STATUS.PENDING_PAYMENT]: 'Chờ thanh toán',
  [ORDER_STATUS.PENDING_CONFIRMATION]: 'Chờ xác nhận',
  [ORDER_STATUS.CONFIRMED]: 'Đã xác nhận',
  [ORDER_STATUS.SHIPPING]: 'Đang giao',
  [ORDER_STATUS.DELIVERED]: CHATBOT_STATUS_COMPLETED,
  [ORDER_STATUS.CANCELLED]: 'Đã huỷ',
  [ORDER_STATUS.RETURNED]: 'Đã trả hàng',
};

/**
 * Thứ bậc của trạng thái trong vòng đời đơn (mục 6.6 của thiết kế). Bảng orders của chatbot không có cột lưu thời điểm
 * của sự kiện (updated_at do trigger tự đặt), nên việc "sự kiện cũ không đè dữ liệu mới" dựa vào thứ bậc này:
 * đơn chỉ đi tiến, không bao giờ lùi.
 */
const STATUS_RANK: Record<string, number> = {
  'Chờ thanh toán': 1,
  'Chờ xác nhận': 2,
  'Đã xác nhận': 3,
  'Đang giao': 4,
  [CHATBOT_STATUS_COMPLETED]: 5,
  'Đã huỷ': 6,
  'Đã trả hàng': 7,
};

/**
 * Có ghi trạng thái mới lên đơn đang có hay không.
 * @param current trạng thái đang nằm trong bảng của chatbot; null khi chưa có đơn
 */
export const shouldApplyStatus = (current: string | null, next: string): boolean => {
  if (current === null) return true;
  return (STATUS_RANK[next] ?? 0) > (STATUS_RANK[current] ?? 0);
};

/** Mã do hệ thống sinh (mục 4.6 của thiết kế). Sự kiện mang mã sai dạng bị bỏ qua thay vì ghi rác sang chatbot. */
const CUSTOMER_CODE = /^KH\d{4,}$/;
const ORDER_CODE = /^DH\d{6,}$/;
const PRODUCT_CODE = /^SP\d{6,}$/;

export const isCustomerCode = (value: unknown): value is string =>
  typeof value === 'string' && CUSTOMER_CODE.test(value);

const money = (value: unknown): number => Math.max(0, Math.round(Number(value) || 0));
const count = (value: unknown): number => Math.max(0, Math.trunc(Number(value) || 0));
const text = (value: unknown): string | null => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : null;
};

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Ngày đặt hàng (cột DATE) theo giờ Việt Nam: đơn đặt lúc 00:30 phải thuộc ngày mới, không phải ngày theo UTC. */
export const orderDateOf = (iso: string): string | null => {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  return new Date(time + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
};

export interface ChatbotOrderItemRow {
  product_id: string;
  product_name: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
}

/**
 * Dòng hàng của đơn. Bảng order_items của chatbot ràng buộc UNIQUE (order_id, product_id), trong khi một đơn của
 * hệ thống có thể có nhiều biến thể của cùng một sản phẩm: các dòng cùng mã SP được gộp lại, đơn giá là giá bình quân.
 */
export const mergeOrderItems = (items: OrderEventItem[] | undefined): ChatbotOrderItemRow[] => {
  const merged = new Map<string, ChatbotOrderItemRow>();
  for (const item of items ?? []) {
    const quantity = count(item?.quantity);
    if (!PRODUCT_CODE.test(String(item?.productCode ?? '')) || quantity <= 0) continue;
    const lineTotal = money(item.lineTotal);
    const existing = merged.get(item.productCode);
    if (!existing) {
      merged.set(item.productCode, {
        product_id: item.productCode,
        product_name: text(item.name),
        quantity,
        unit_price: money(item.unitPrice),
        line_total: lineTotal,
      });
      continue;
    }
    existing.quantity += quantity;
    existing.line_total += lineTotal;
    existing.unit_price = Math.round(existing.line_total / existing.quantity);
  }
  return [...merged.values()];
};

/**
 * Giá trị hợp lệ của cột orders.payment_status bên chatbot (ràng buộc CHECK của migration 0015): đúng mã PAYMENT_STATUS của
 * cửa hàng; chatbot tự đổi sang nhãn tiếng Việt khi đọc. Giá trị lạ -> null (không ghi rác).
 */
const PAYMENT_STATUSES = new Set<string>(Object.values(PAYMENT_STATUS));
export const paymentStatusOf = (value: unknown): PAYMENT_STATUS | null =>
  typeof value === 'string' && PAYMENT_STATUSES.has(value) ? (value as PAYMENT_STATUS) : null;

export interface ChatbotOrderRow {
  order_id: string;
  customer_id: string;
  /** Không phải cột của orders: dùng để tạo dòng khách tối thiểu khi đơn tới trước sự kiện đăng ký. */
  customer_name: string;
  order_date: string;
  status: string;
  channel: string;
  payment_method: string;
  /** Mã PAYMENT_STATUS của cửa hàng; null = sự kiện không mang giá trị hợp lệ. */
  payment_status: PAYMENT_STATUS | null;
  /** Đơn đã huỷ sau khi khách trả tiền, cửa hàng đang phải hoàn tiền. */
  refund_required: boolean;
  shipping_address: string | null;
  item_count: number;
  subtotal: number;
  voucher_code: string | null;
  discount: number;
  shipping_fee: number;
  total: number;
  items: ChatbotOrderItemRow[];
}

/**
 * Sự kiện đơn hàng -> dòng của bảng orders kèm các dòng order_items.
 * @param channel giá trị cột channel của đơn đặt qua hệ thống (dữ liệu gốc có "Website", "App", "Cửa hàng")
 * @returns null khi sự kiện không nên ghi: trạng thái nội bộ, mã sai dạng, ngày đặt sai
 */
export const toChatbotOrder = (event: OrderEvent, channel: string): ChatbotOrderRow | null => {
  const status = CHATBOT_ORDER_STATUS[event?.status];
  const orderDate = orderDateOf(event?.createdAt);
  if (!status || !orderDate || !ORDER_CODE.test(String(event.orderCode ?? '')) || !isCustomerCode(event.customerCode))
    return null;

  const items = mergeOrderItems(event.items);
  return {
    order_id: event.orderCode,
    customer_id: event.customerCode,
    customer_name: text(event.customerName) ?? event.customerCode,
    order_date: orderDate,
    status,
    channel,
    payment_method: PAYMENT_METHOD_LABELS[event.paymentMethod] ?? String(event.paymentMethod),
    payment_status: paymentStatusOf(event.paymentStatus),
    refund_required: event.refundRequired === true,
    shipping_address: text(event.shippingAddress),
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal: money(event.subtotal),
    voucher_code: text(event.voucherCode),
    discount: money(event.discount),
    shipping_fee: money(event.shippingFee),
    total: money(event.totalAmount),
    items,
  };
};

export interface ChatbotCustomerRow {
  customer_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
}

/** Sự kiện user-registered hoặc customer-updated -> dòng của bảng customers. null với tài khoản không phải khách hàng. */
export const toChatbotCustomer = (event: {
  customerCode: string | null;
  name: string;
  email: string | null;
  phone: CustomerUpdatedEvent['phone'];
}): ChatbotCustomerRow | null => {
  const fullName = text(event?.name);
  if (!isCustomerCode(event?.customerCode) || !fullName) return null;
  return {
    customer_id: event.customerCode,
    full_name: fullName,
    // phone và email có ràng buộc UNIQUE: chuỗi rỗng phải thành null, nếu không hai khách không có số sẽ đụng nhau.
    email: text(event.email)?.toLowerCase() ?? null,
    phone: text(event.phone),
  };
};

export interface ChatbotProductRow {
  product_id: string;
  product_name_vn: string;
  product_name_en: string | null;
  brand: string | null;
  origin: string | null;
  category_group: string | null;
  category: string | null;
  /**
   * Cây danh mục của cửa hàng, cấp 1–4. `undefined` khi sự kiện không mang (bên phát cũ): giữ nguyên giá trị đang có.
   * Khác `category` / `category_group` (phân loại riêng của chatbot), bốn cột này là bản sao nguyên văn của catalog.
   */
  category_levels?: [string | null, string | null, string | null, string | null];
  skin_type: string | null;
  sale_price: number;
  original_price: number | null;
  stock_quantity: number;
  sold_count: number;
  is_active: boolean;
  image_url: string | null;
  /** Trang sản phẩm của CỬA HÀNG (không phải website nguồn dữ liệu gốc), để thẻ sản phẩm trong chat dẫn về cửa hàng. */
  product_url: string;
  /**
   * Chữ mô tả (cùng tên cột của chatbot; `highlights` = mô tả ngắn của catalog). null khi sự kiện không mang hoặc
   * catalog để trống: giữ nguyên giá trị chatbot đang có, không xoá chữ của dữ liệu gốc.
   */
  description: string | null;
  usage_instructions: string | null;
  benefits: string | null;
  highlights: string | null;
  /**
   * Các biến thể cho bảng `product_variants` CÓ SẴN của chatbot (đồ thị tri thức đọc bảng này để trả lời "50ml giá bao
   * nhiêu, còn không"). `undefined` khi sự kiện không mang biến thể (bên phát cũ): không đụng dữ liệu biến thể của chatbot.
   */
  variants?: ChatbotVariantRow[];
}

/** Một biến thể, tên cột theo bảng `product_variants` của chatbot. `variant_id` là khoá biến thể bên catalog. */
export interface ChatbotVariantRow {
  variant_id: string;
  variant_title: string;
  option1: string | null;
  option2: string | null;
  option3: string | null;
  sku: string | null;
  sale_price: number;
  original_price: number | null;
  available: boolean;
  inventory_quantity: number;
}

const VARIANT_ID = /^\d{1,19}$/;

/** Bỏ khoảng trắng và dấu / cuối của một địa chỉ gốc ("http://localhost:3000/" -> "http://localhost:3000"). */
export const normalizeBaseUrl = (url: string): string => url.trim().replace(/\/+$/, '');

/** Slug hợp lệ của trang sản phẩm: chữ thường không dấu, số, gạch ngang (quy tắc slug của catalog). */
const PRODUCT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Link trang sản phẩm của cửa hàng: `${FRONTEND_URL}/products/${slug}`. Sự kiện của bên phát cũ không có slug (hoặc slug
 * sai dạng) thì dùng mã SP: frontend vẫn mở được và chuyển hướng 308 sang slug.
 */
export const productUrlOf = (frontendUrl: string, code: string, slug?: string | null): string => {
  const key = typeof slug === 'string' ? slug.trim() : '';
  return `${normalizeBaseUrl(frontendUrl)}/products/${PRODUCT_SLUG.test(key) ? key : code}`;
};

/**
 * Sự kiện product-upserted -> dòng của bảng products. Cột nào được ghi đè khi cập nhật: xem ChatbotRepository.upsertProduct.
 * @param frontendUrl địa chỉ frontend của cửa hàng (FRONTEND_URL)
 */
export const toChatbotProduct = (event: ProductUpsertedEvent, frontendUrl: string): ChatbotProductRow | null => {
  const name = text(event?.name);
  if (!PRODUCT_CODE.test(String(event?.code ?? '')) || !name) return null;
  return {
    product_id: event.code,
    product_name_vn: name,
    product_name_en: text(event.nameEn),
    brand: text(event.brand),
    origin: text(event.origin),
    category_group: text(event.categoryGroup),
    category: text(event.category),
    category_levels: Array.isArray(event.categoryLevels)
      ? ([0, 1, 2, 3].map((level) => text(event.categoryLevels?.[level])) as ChatbotProductRow['category_levels'])
      : undefined,
    skin_type: text(event.skinType),
    sale_price: money(event.salePrice),
    original_price:
      event.originalPrice === null || event.originalPrice === undefined ? null : money(event.originalPrice),
    stock_quantity: count(event.stockQuantity),
    sold_count: count(event.soldCount),
    is_active: event.isActive !== false,
    image_url: text(event.imageUrl),
    product_url: productUrlOf(frontendUrl, event.code, event.slug),
    description: text(event.description),
    usage_instructions: text(event.usageInstructions),
    benefits: text(event.benefits),
    highlights: text(event.shortDescription),
    ...(Array.isArray(event.variants)
      ? {
          variants: event.variants
            .filter((variant) => text(variant?.title) && VARIANT_ID.test(String(variant?.variantId ?? '')))
            .map((variant): ChatbotVariantRow => {
              const title = text(variant.title) as string;
              const [option1, option2, option3] = title.split(' / ').map((part) => text(part));
              return {
                variant_id: String(variant.variantId),
                variant_title: title,
                option1: option1 ?? null,
                option2: option2 ?? null,
                option3: option3 ?? null,
                sku: text(variant.sku),
                sale_price: money(variant.salePrice),
                original_price:
                  variant.originalPrice === null || variant.originalPrice === undefined
                    ? null
                    : money(variant.originalPrice),
                available: variant.available === true,
                // Không bán được (hết hàng, hàng tặng, tester): số lượng 0 để chatbot không báo "còn N" cho thứ không mua được.
                inventory_quantity: variant.available === true ? count(variant.stockQuantity) : 0,
              };
            }),
        }
      : {}),
  };
};

/** Một hạng thành viên của cài đặt cửa hàng (`loyalty.tiers`): khách có tổng chi từ `minSpent` trở lên. */
export interface LoyaltyTier {
  name: string;
  minSpent: number;
}

/**
 * Hạng thành viên theo tổng chi của các đơn "Hoàn thành", theo `loyalty.tiers` của trang Cài đặt (catalog): hạng có
 * `minSpent` cao nhất mà khách đạt. Không viết cứng ngưỡng nào ở đây.
 * @param tiers hạng đọc từ cài đặt; null hoặc rỗng (chưa từng đọc được) thì không đoán, trả null
 * @returns tên hạng; null khi chưa biết hạng, hoặc khi khách chưa đạt hạng thấp nhất (cài đặt không có hạng 0đ)
 */
export const tierOf = (totalSpent: number, tiers: readonly LoyaltyTier[] | null | undefined): string | null => {
  if (!tiers?.length) return null;
  const spent = Number.isFinite(totalSpent) ? totalSpent : 0;
  const reached = tiers
    .filter((tier) => typeof tier?.name === 'string' && tier.name.trim() && Number.isFinite(tier.minSpent))
    .filter((tier) => spent >= tier.minSpent)
    .sort((a, b) => b.minSpent - a.minSpent);
  return reached[0]?.name.trim() ?? null;
};

/** Hạng của khách mới chưa có đơn hoàn thành (hạng có `minSpent = 0` của cài đặt); chưa biết cài đặt thì null. */
export const defaultTierOf = (tiers: readonly LoyaltyTier[] | null | undefined): string | null => tierOf(0, tiers);

/** Danh sách tiền tố mã lấy từ biến AI_BRIDGE_ONLY_CODES ("KH999,DH9999"); rỗng nghĩa là không lọc. */
export const parseCodeFilter = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((prefix) => prefix.trim())
    .filter(Boolean);

/**
 * Bộ lọc dùng khi chạy thử trên môi trường dùng chung: chỉ đồng bộ các bản ghi có mã bắt đầu bằng một tiền tố cho phép,
 * để sự kiện thử của người khác không ghi vào dữ liệu thật của chatbot. Chạy thật để trống (nhận mọi mã).
 */
export const isAllowedCode = (prefixes: string[], code: string): boolean =>
  prefixes.length === 0 || (Boolean(code) && prefixes.some((prefix) => code.startsWith(prefix)));
