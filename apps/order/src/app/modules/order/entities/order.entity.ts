import { Column, Entity, Index, OneToMany } from 'typeorm';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { BaseEntity } from '@common/utils/base.entity';
import { OrderItem } from './order-item.entity';
import { OrderStatusHistory } from './order-status-history.entity';

/**
 * Đơn hàng (Hình 7.6 của tài liệu thiết kế). Tiền, tên khách, địa chỉ là ảnh chụp lúc đặt, không tính lại về sau.
 * `voucherCode` không có trong ERD: chụp lại để đơn lịch sử nhập từ chatbot (voucher không còn trong bảng vouchers)
 * vẫn giữ được mã, và để sự kiện Kafka không phải join.
 */
@Entity({ name: 'orders' })
@Index(['customerCode', 'createdAt'])
@Index(['orderStatus', 'createdAt'])
export class Order extends BaseEntity {
  /** DH + 6 chữ số, lấy từ sequence `order_code_seq`; cũng là nội dung chuyển khoản SePay. */
  @Column({ type: 'varchar', length: 16, unique: true })
  orderCode: string;

  @Column({ type: 'varchar', length: 16 })
  customerCode: string;

  @Column({ type: 'varchar', length: 255 })
  customerName: string;

  /** Để gửi thư; null nếu không biết. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  customerEmail: string | null;

  /** Tạm tính: tổng giá gốc. */
  @Column({ type: 'int' })
  subtotal: number;

  @Column({ type: 'int', default: 0 })
  itemDiscount: number;

  @Column({ type: 'int', default: 0 })
  voucherDiscount: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  voucherCode: string | null;

  @Column({ type: 'int', default: 0 })
  shippingFee: number;

  @Column({ type: 'int' })
  totalAmount: number;

  // payment_method, payment_status, paid_at sao chép từ payments vì frontend đọc và lọc theo chúng;
  // luôn cập nhật trong cùng transaction với payments (mục 7.2).
  @Column({ type: 'varchar', length: 16 })
  paymentMethod: PAYMENT_METHOD;

  @Column({ type: 'varchar', length: 16 })
  paymentStatus: PAYMENT_STATUS;

  @Column({ type: 'varchar', length: 255, nullable: true })
  paymentFailureReason: string | null;

  @Column({ type: 'varchar', length: 24 })
  orderStatus: ORDER_STATUS;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 255 })
  shipFullName: string;

  @Column({ type: 'varchar', length: 32 })
  shipPhone: string;

  @Column({ type: 'varchar', length: 120 })
  shipProvince: string;

  @Column({ type: 'varchar', length: 120 })
  shipDistrict: string;

  @Column({ type: 'varchar', length: 120 })
  shipWard: string;

  @Column({ type: 'varchar', length: 500 })
  shipAddressLine: string;

  /** users.id của nhân viên xử lý đơn (bên user-access). */
  @Column({ type: 'varchar', length: 64, nullable: true })
  handledBy: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  invoiceFileUrl: string | null;

  /** Mã tệp hoá đơn bên media, để xoá khi cần. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  invoicePublicId: string | null;

  /**
   * Phải hoàn tiền tay: đơn đã nhận tiền (một phần hoặc đủ) rồi bị huỷ, hoặc khách chuyển thừa (hoàn phần thừa).
   * Nhân viên chuyển trả ở ngân hàng rồi bấm "Đã hoàn tiền" thì cờ tắt.
   */
  @Column({ type: 'boolean', default: false })
  refundRequired: boolean;

  /** Lần gần nhất nhân viên ghi nhận "Đã hoàn tiền"; null khi chưa hoàn lần nào. */
  @Column({ type: 'timestamptz', nullable: true })
  refundedAt: Date | null;

  /** Email của nhân viên ghi nhận hoàn tiền. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  refundedBy: string | null;

  /** Mã tham chiếu lệnh chuyển hoàn tiền của ngân hàng. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  refundReference: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  refundNote: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  cancelReason: string | null;

  @OneToMany(() => OrderItem, (item) => item.order)
  items: OrderItem[];

  @OneToMany(() => OrderStatusHistory, (history) => history.order)
  statusHistory: OrderStatusHistory[];
}
