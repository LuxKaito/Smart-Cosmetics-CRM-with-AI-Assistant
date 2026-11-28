/** Dịch vụ ảnh QR công khai của SePay; không cần khoá (mục 9.1 của tài liệu thiết kế). */
const SEPAY_QR_ENDPOINT = 'https://qr.sepay.vn/img';

/**
 * Đường dẫn ảnh QR chuyển khoản. Trả null khi cửa hàng chưa cấu hình số tài khoản (không được dựng QR trỏ tới
 * một tài khoản không có thật) hoặc khi không còn số tiền nào phải trả.
 */
export const buildSepayQrUrl = (input: {
  accountNumber: string;
  bankCode: string;
  amount: number;
  content: string;
}): string | null => {
  if (!input.accountNumber || input.amount <= 0) return null;
  const params = new URLSearchParams({
    acc: input.accountNumber,
    bank: input.bankCode,
    amount: String(Math.round(input.amount)),
    des: input.content,
  });
  // URLSearchParams viết dấu cách thành "+"; đổi sang %20 để mọi trình đọc QR hiểu giống nhau.
  return `${SEPAY_QR_ENDPOINT}?${params.toString().replace(/\+/g, '%20')}`;
};

export const paymentDueAt = (from: Date, holdMinutes: number): Date => new Date(from.getTime() + holdMinutes * 60_000);
