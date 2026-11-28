// Hợp đồng TCP của pdf-generator.

export interface OrderInvoiceItem {
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** pdf_generator.create_order_invoice_pdf: trả chuỗi base64 của file PDF. */
export interface OrderInvoicePdfTcpRequest {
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
}

export type OrderInvoicePdfTcpResponse = string;
