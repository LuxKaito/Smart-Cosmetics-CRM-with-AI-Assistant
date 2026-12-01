# Quản lý giao diện trang chủ theo ô (banner + bài viết) — thiết kế

Người dùng đã chọn: **hướng 1** (ô cố định khai báo trong code) và **(a)** cho "LuxBerry có gì HOT?" (admin đặt ảnh
từng thẻ, thẻ trống lấy tự động).

## Vấn đề

- Trang Nội dung là một bảng trộn mọi banner: không biết ảnh nằm đâu trên trang, ô nào trống, ô nào đang dùng ảnh nào.
- Không giới hạn theo ô (ô Bán chạy hiện 1 ảnh nhưng thêm bao nhiêu cũng được), không hướng dẫn tỉ lệ ảnh, liên kết gõ tay.
- Lưu xong trang chủ không đổi ngay (Data Cache 60 giây của Next + `staleTime` 5 phút của React Query) nên admin tưởng lỗi.
- "Có gì HOT?" chỉ lấy tự động, admin không đặt được ảnh.

## Khái niệm: Ô (slot)

Mỗi vị trí trên trang chủ là một ô khai báo sẵn trong code backend (một nguồn duy nhất), frontend đọc qua API.

| Mã         | Tên hiển thị              | Tối đa cùng lúc       | Tỉ lệ ảnh                                             | Ô trống thì                                                  |
| ---------- | ------------------------- | --------------------- | ----------------------------------------------------- | ------------------------------------------------------------ |
| HERO       | Băng chuyền chính         | 6                     | đo từ CSS hiện tại                                    | giữ cách hiện nay                                            |
| PROMO      | Ô ưu đãi cạnh băng chuyền | 2                     | đo từ CSS                                             | ẩn ô                                                         |
| HOT        | LuxBerry có gì HOT?       | 14 (`HOT_MAX_GROUPS`) | 4:1 (1500×375)                                        | lấy tự động (thẻ admin đứng trước, tự động lấp phần còn lại) |
| BESTSELLER | Top bán chạy              | 9 (một ảnh mỗi tab)   | 1106:2560 (820×1898), ảnh điện thoại 20:13 (1200×780) | tab không có ảnh thì ẩn cột ảnh                              |
| BRAND      | Thương hiệu nổi bật       | 16                    | đo từ CSS                                             | ẩn khu                                                       |
| (bài viết) | Góc làm đẹp               | 8 bài ghim            | ảnh bìa 4:3                                           | lấy bài mới nhất                                             |

Kích thước gợi ý = 2 lần kích thước hiển thị lớn nhất (màn hình retina). Giới hạn tính **tại mọi thời điểm**: số banner
đang bật có khoảng thời gian hiển thị giao nhau với banner mới không được vượt giới hạn → đặt lịch thay thế trước được
(ví dụ một tab của ô Bán chạy: ảnh A đến 30/11, ảnh B từ 01/12).

Cập nhật 2026-12-02: ảnh HOT và Top bán chạy trước đây ghi cứng trong frontend nay đều là banner quản trị
(`npx nx run catalog:seed-home-banners` nạp 7 thẻ thương hiệu HOT và 9 ảnh Top bán chạy). Ô BESTSELLER thành "mỗi tab
một ảnh": tab = slug trong liên kết `/collections/{slug}?sort=-soldCount` (`all` = "Toàn bộ"); hai ảnh đang bật cùng tab
không được hiện cùng lúc (`BANNER_TAB_TAKEN`, 409; cùng cách tính theo thời gian như giới hạn ô, nên vẫn xếp lịch thay thế
được). Trang chủ công khai giữ ảnh đầu tiên theo thứ tự ô của mỗi tab (phòng dữ liệu cũ). Banner có thêm
`mobileImageUrl` (ảnh cho màn ≤ 720px, ô có `mobileImage`).

## Banner

- Thêm cột `startsAt`, `endsAt` (timestamptz, null = không giới hạn), `caption` (dòng chữ nhỏ trên thẻ HOT, tuỳ chọn).
- `title` bắt buộc (làm mô tả ảnh `alt`).
- Trạng thái tính ra (không lưu): `DISABLED` (tắt) · `SCHEDULED` (chưa tới giờ) · `EXPIRED` (đã hết) · `LIVE`.
- Khách: chỉ banner LIVE, theo `sortOrder`, cắt theo giới hạn ô (phòng dữ liệu cũ).
- HOT: `linkUrl` bắt buộc là `/collections/{slug}` của danh mục có thật hoặc `/collections/all?brands=<tên>` của thương
  hiệu có thật (không phân biệt hoa thường); 2 sản phẩm của thẻ là 2 sản phẩm bán chạy nhất của danh mục / thương hiệu.
- BESTSELLER: `linkUrl` bắt buộc là `/collections/{slug}?sort=-soldCount`, slug là `all` hoặc danh mục có thật.
- Lỗi: `BANNER_SLOT_FULL` (409, kèm `limit`), `BANNER_SCHEDULE_INVALID` (400, `endsAt <= startsAt`),
  `BANNER_LINK_INVALID` (400, HOT / BESTSELLER sai liên kết), `BANNER_TAB_TAKEN` (409, tab Top bán chạy đã có ảnh).
- API quản trị mới: `GET /admin/content/slots` (định nghĩa ô + số đang hiện / lên lịch),
  `PUT /admin/content/banners/reorder` `{ position, ids[] }`.

## Bài viết

- "Lên lịch đăng" = `status=PUBLISHED` và `publishedAt` ở tương lai; khách chỉ thấy bài có `publishedAt <= now`
  (danh sách, chi tiết, sitemap). Lọc quản trị thêm `SCHEDULED`.
- Ghim lên "Góc làm đẹp": cột `pinnedOrder` (int, null = không ghim), tối đa 8, chỉ bài đã đăng và không phải Chính sách.
  API `PUT /admin/content/posts/pins` `{ ids[] }` (thứ tự = thứ tự hiển thị). Trang chủ: bài ghim trước, bài mới nhất lấp
  cho đủ.
- Bài Chính sách giữ cố định ở chân trang/menu như hiện nay.

## Giao diện quản trị (`/admin/content`)

- Tab **Giao diện trang chủ**: trái là sơ đồ trang chủ (các ô theo đúng thứ tự trên trang, mỗi ô ghi `đang hiện/tối đa`
  và nhãn "Đang dùng ảnh mặc định" / "Đang lấy tự động" khi trống); phải là bảng của ô đang chọn:
  - danh sách ảnh hiển thị đúng tỉ lệ ô, chip trạng thái, khoảng thời gian; nút biểu tượng: lên/xuống (đổi thứ tự), sửa,
    bật/tắt (bật xanh), xoá (đỏ);
  - "Thêm ảnh" bị khoá kèm lý do khi ô đã đủ ở thời điểm hiện tại;
  - xem trước ô "như ngày …" (chọn ngày giờ) và nút mở trang chủ.
- Hộp thêm/sửa: tiêu đề (bắt buộc), tải ảnh có **khung cắt đúng tỉ lệ ô** (xuất WebP rồi tải lên kho ảnh), **chọn liên
  kết từ danh sách** (danh mục, sản phẩm, bài viết hoặc gõ tay), hẹn giờ bắt đầu/kết thúc, bật/tắt. Ô HOT: chọn danh mục
  thay cho liên kết, `caption` tuỳ chọn.
- Tab **Bài viết**: tab Nháp / Lên lịch / Đã đăng; khu "Ghim trên trang chủ (x/8)" có lên/xuống; nút biểu tượng ghim/bỏ
  ghim; ảnh bìa có khung cắt 4:3; chọn ngày đăng (tương lai = lên lịch).

## Cập nhật ngay

- Các hàm lấy banner/bài viết phía server của Next gắn tag `content`; route handler `POST /api/revalidate/content` kiểm tra
  phiên đăng nhập (gọi `/auth/me` với cookie của người gọi, cần quyền `content.update`) rồi `revalidateTag('content')`.
- Sau mỗi lần lưu/xoá/đổi thứ tự/ghim, trang quản trị gọi route đó và làm mới cache React Query của trang chủ.

## Kiểm tra

- Backend: unit test giới hạn ô theo khoảng thời gian giao nhau, trạng thái tính ra, lọc khách, đổi thứ tự, ghim, lịch
  đăng bài; e2e smoke thêm bước banner + ghim bài.
- Frontend: tsc, eslint; trình duyệt: thêm banner Bán chạy → trang chủ đổi ngay; ô đầy thì khoá nút; HOT có thẻ admin +
  thẻ tự động; ghim bài hiện ở Góc làm đẹp.
