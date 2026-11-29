import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';
import { PostContentFormat, PostStatus, PostType } from '../utils/content-input.util';

/**
 * Bài viết: tin tức và bài review mỹ phẩm (mục 6.9, 7.4 của tài liệu thiết kế). Hai cột `slogan` và `detail_images`
 * không có trong ERD; thêm vào vì giao diện bài viết của frontend hiện dòng chữ nổi bật và các ảnh chèn trong bài.
 */
@Entity({ name: 'posts' })
@Index(['status', 'type', 'publishedAt'])
export class Post extends BaseEntity {
  @Column({ type: 'varchar', length: 16 })
  type: PostType;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'varchar', length: 300, unique: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  excerpt: string | null;

  @Column({ type: 'text' })
  content: string;

  /** Bài cũ (nạp từ dữ liệu mẫu) là TEXT; bài soạn bằng trình soạn mới là HTML, đã lọc bằng sanitize-html khi ghi. */
  @Column({ type: 'varchar', length: 8, default: 'TEXT' })
  contentFormat: PostContentFormat;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  thumbnailUrl: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  slogan: string | null;

  /** Mô tả cho máy tìm kiếm và thẻ chia sẻ (thẻ meta description, og:description); trống thì dùng `excerpt`. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  metaDescription: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  detailImages: string[];

  @Column({ type: 'varchar', length: 16, default: 'DRAFT' })
  status: PostStatus;

  /** users.id của người viết bên dịch vụ user-access; rỗng với bài nạp từ dữ liệu mẫu. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  authorUserId: string | null;

  /**
   * Thời điểm xuất bản lần đầu; giữ nguyên khi bài bị gỡ rồi đăng lại. Ở tương lai = lên lịch đăng: khách chưa thấy
   * bài cho tới mốc này.
   */
  @Column({ type: 'timestamptz', nullable: true })
  publishedAt: Date | null;

  /**
   * Thứ tự ghim ở "Góc làm đẹp" trên trang chủ (0 là đầu); null là không ghim. Chỉ bài đang hiện cho khách, không phải
   * trang chính sách; gỡ đăng hoặc đổi sang POLICY thì tự bỏ ghim.
   */
  @Index()
  @Column({ type: 'int', nullable: true })
  pinnedOrder: number | null;
}
