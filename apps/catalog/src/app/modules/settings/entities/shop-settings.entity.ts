import { Check, Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Khoá chính của dòng cài đặt duy nhất. */
export const SHOP_SETTINGS_ID = 1;

/**
 * Cài đặt cửa hàng: bảng chỉ có MỘT dòng (`id = 1`), cột tách theo nhóm shop_, shipping_, payment_, booking_.
 * Không kế thừa BaseEntity vì khoá chính cố định, không tự tăng. `websiteUrl` không lưu ở đây (lấy từ FRONTEND_URL).
 */
@Entity({ name: 'shop_settings' })
@Check('"id" = 1')
export class ShopSettings {
  @PrimaryColumn({ type: 'smallint', default: SHOP_SETTINGS_ID })
  id: number;

  @Column({ type: 'varchar', length: 255 })
  shopName: string;

  @Column({ type: 'varchar', length: 500 })
  shopAddress: string;

  @Column({ type: 'varchar', length: 255 })
  shopHotline: string;

  @Column({ type: 'varchar', length: 255 })
  shopEmail: string;

  /** `text`: link tự sinh từ tên + địa chỉ đã mã hoá URL có thể dài hơn 500 ký tự. */
  @Column({ type: 'text' })
  shopMapsUrl: string;

  @Column({ type: 'varchar', length: 255 })
  shopOpeningHours: string;

  /** Phí giao nội thành TP.HCM (đồng). */
  @Column({ type: 'int' })
  shippingInnerHcmFee: number;

  /** Phí giao tỉnh khác (đồng). */
  @Column({ type: 'int' })
  shippingNationwideFee: number;

  /** Tiền hàng từ mức này được miễn phí giao (đồng). */
  @Column({ type: 'int' })
  shippingFreeThreshold: number;

  /** Thời gian giữ đơn chờ chuyển khoản (phút). */
  @Column({ type: 'int' })
  paymentHoldMinutes: number;

  /** Giờ bắt đầu, kết thúc nhận lịch tư vấn, dạng HH:mm. */
  @Column({ type: 'varchar', length: 5 })
  bookingOpen: string;

  @Column({ type: 'varchar', length: 5 })
  bookingClose: string;

  @Column({ type: 'int' })
  bookingSlotMinutes: number;

  @Column({ type: 'int' })
  bookingConsultants: number;

  @Column({ type: 'int' })
  bookingLeadMinutes: number;

  @Column({ type: 'int' })
  bookingMaxDaysAhead: number;

  @Column({ type: 'int' })
  bookingMaxActivePerCustomer: number;

  /** Email admin sửa lần cuối; null với dòng vừa khởi tạo. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
