import { InvoiceShopInfo } from '../settings';

// Hợp đồng TCP của pdf-generator.

export interface OrderInvoiceItem {
  name: string;
  /** Tên biến thể đã đặt ("50ml"); thiếu hoặc null với đơn cũ: hoá đơn chỉ in tên sản phẩm. */
  variantTitle?: string | null;
  /** Nhãn phân loại lúc đặt ("Dung tích"); thiếu hoặc null (đơn cũ) = "Phân loại". */
  variantLabel?: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** pdf_generator.create_order_invoice_pdf: trả chuỗi base64 của file PDF. */
export interface OrderInvoicePdfTcpRequest {
  /** Thông tin cửa hàng in ở đầu hoá đơn; order đọc từ cài đặt cửa hàng (catalog) lúc dựng hoá đơn. */
  shop: InvoiceShopInfo;
  orderCode: string;
  createdAt: string;
  customerName: string;
  customerEmail: string | null;
  shipping: { fullName: string; phone: string; address: string };
  items: OrderInvoiceItem[];
  subtotal: number;
  itemDiscount: number;
  voucherDiscount: number;
  shippingFee: number;
  totalAmount: number;
  paymentMethod: string;
  paymentStatus: string;
  /** Mã thanh toán (nội dung chuyển khoản, LB…) của đơn SePay; null hoặc thiếu với COD. */
  paymentCode?: string | null;
  /** Mã tham chiếu ngân hàng của các khoản chuyển đã ghi vào đơn; rỗng hoặc thiếu khi chưa có. */
  bankReferences?: string[];
}

export type OrderInvoicePdfTcpResponse = string;
