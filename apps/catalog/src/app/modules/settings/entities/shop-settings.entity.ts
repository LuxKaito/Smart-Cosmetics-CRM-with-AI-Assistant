import { Check, Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import {
  BookingServiceSettingDto,
  DayRangeDto,
  LoyaltyTierDto,
  PaymentMethodsDto,
  ShopFeaturedCategoryDto,
  ShopHighlightDto,
  ShopSocialsDto,
} from '@common/interfaces/gateway/settings/settings.dto';

/** Khoá chính của dòng cài đặt duy nhất. */
export const SHOP_SETTINGS_ID = 1;

/**
 * Cài đặt cửa hàng: bảng chỉ có MỘT dòng (`id = 1`), cột tách theo nhóm shop_, shipping_, payment_, booking_,
 * loyalty_, inventory_.
 * Không kế thừa BaseEntity vì khoá chính cố định, không tự tăng. `websiteUrl` không lưu ở đây (lấy từ FRONTEND_URL).
 *
 * Các cột thêm sau khi dòng `id = 1` đã có trong database (danh sách dạng jsonb, ngưỡng tồn kho) đều nullable:
 * synchronize thêm cột với giá trị null, mapper đọc null thành giá trị khởi tạo của settings-defaults.ts, lần lưu đầu
 * tiên ghi giá trị thật. Không cần migration dữ liệu.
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

  /** Dải cam kết dịch vụ ở footer; null = chưa lưu lần nào (dùng giá trị khởi tạo). */
  @Column({ type: 'jsonb', nullable: true })
  shopHighlights: ShopHighlightDto[] | null;

  @Column({ type: 'jsonb', nullable: true })
  shopSocials: Partial<ShopSocialsDto> | null;

  /** Dòng chữ chạy đầu trang. */
  @Column({ type: 'jsonb', nullable: true })
  shopAnnouncements: string[] | null;

  /** Ô "Danh mục nổi bật" ở trang chủ; null = chưa lưu lần nào (trang chủ tự chọn). */
  @Column({ type: 'jsonb', nullable: true })
  shopFeaturedCategories: ShopFeaturedCategoryDto[] | null;

  /** Phí giao nội thành TP.HCM (đồng). */
  @Column({ type: 'int' })
  shippingInnerHcmFee: number;

  /** Phí giao tỉnh khác (đồng). */
  @Column({ type: 'int' })
  shippingNationwideFee: number;

  /** Tiền hàng từ mức này được miễn phí giao (đồng). */
  @Column({ type: 'int' })
  shippingFreeThreshold: number;

  /** Các cách viết tên tỉnh tính là nội thành. */
  @Column({ type: 'jsonb', nullable: true })
  shippingInnerProvinces: string[] | null;

  /** Số ngày giao dự kiến `{min, max}`. */
  @Column({ type: 'jsonb', nullable: true })
  shippingInnerDays: DayRangeDto | null;

  @Column({ type: 'jsonb', nullable: true })
  shippingNationwideDays: DayRangeDto | null;

  /** Thời gian giữ đơn chờ chuyển khoản (phút). */
  @Column({ type: 'int' })
  paymentHoldMinutes: number;

  /** Phương thức thanh toán đang nhận `{cod, sepay}`. */
  @Column({ type: 'jsonb', nullable: true })
  paymentMethods: PaymentMethodsDto | null;

  /** Giờ bắt đầu, kết thúc nhận lịch tư vấn, dạng HH:mm. */
  @Column({ type: 'varchar', length: 5 })
  bookingOpen: string;

  @Column({ type: 'varchar', length: 5 })
  bookingClose: string;

  @Column({ type: 'int' })
  bookingSlotMinutes: number;

  /** Số phòng tư vấn; từ khi có `bookingRooms` luôn ghi bằng số phần tử của danh sách đó. */
  @Column({ type: 'int' })
  bookingConsultants: number;

  /** Tên các phòng tư vấn theo thứ tự (ghế i = phần tử i - 1). Dòng cũ null: mapper sinh "Phòng tư vấn 1…n". */
  @Column({ type: 'jsonb', nullable: true })
  bookingRooms: string[] | null;

  @Column({ type: 'int' })
  bookingLeadMinutes: number;

  @Column({ type: 'int' })
  bookingMaxDaysAhead: number;

  @Column({ type: 'int' })
  bookingMaxActivePerCustomer: number;

  /** Dịch vụ tư vấn. */
  @Column({ type: 'jsonb', nullable: true })
  bookingServices: BookingServiceSettingDto[] | null;

  /** Hạng thành viên, `minSpent` giảm dần. */
  @Column({ type: 'jsonb', nullable: true })
  loyaltyTiers: LoyaltyTierDto[] | null;

  @Column({ type: 'int', nullable: true })
  inventoryLowStockThreshold: number | null;

  @Column({ type: 'int', nullable: true })
  inventoryBestSellerMinSold: number | null;

  /** Email admin sửa lần cuối; null với dòng vừa khởi tạo. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
