# Gộp trang quản trị và khu nhân viên thành một

**Mục tiêu:** Một giao diện quản trị duy nhất (bố cục theo ứng dụng CN1N trong `Desktop/Test_QR/apps/web`): thanh bên
chia nhóm, tài khoản ở góc dưới trái, nút "Thu gọn"; module hiện theo QUYỀN của tài khoản (quản trị viên thấy hết, nhân
viên thấy đơn hàng, lịch hẹn, khách hàng); bỏ mục "Khu nhân viên"; một dashboard có biểu đồ, khối nào hiện theo quyền.

**Repo:** frontend (Next.js 15, React 18, Tailwind 3, recharts 2 đã có). Backend không đổi API: dùng
`GET /admin/overview` (quyền `statistics.view`) và `GET /staff/overview` (quyền đơn hàng / lịch hẹn) đang có; quyền của
người dùng lấy từ `/auth/me` (`permissions`).

## Quyền (đã có trong user-access)

- Nhân viên: `order.get_all|confirm|reject|update_status|cancel`, `customer.get_all|get_by_id`,
  `appointment.get_all|update_status|manage`.
- Quản trị viên: thêm `product.*`, `voucher.*`, `user.*`, `content.*`, `media.upload`, `statistics.view`,
  `payment.reconcile`, `settings.manage`.

## Đường dẫn

- Mọi trang quản trị nằm dưới `/admin`: `/admin` (dashboard), `/admin/orders`, `/admin/orders/[code]`,
  `/admin/appointments`, `/admin/customers`, `/admin/customers/[code]`, cùng các trang admin hiện có.
- `/staff`, `/staff/orders…`, `/staff/appointments`, `/staff/customers…`, `/admin/overview` → 308 sang đường mới
  (`next.config.mjs` `redirects`), để link trong email, bookmark, e2e cũ vẫn chạy.
- Layout `/admin` cho vào khi là quản trị viên HOẶC nhân viên; mỗi trang khai quyền cần có, thiếu quyền thì hiện
  "Bạn không có quyền xem mục này" kèm nút về Tổng quan (không 404, không lộ dữ liệu: API cũng chặn).

## Thanh bên (theo CN1N)

- Logo trên cùng; nhóm có tiêu đề chữ hoa nhỏ: **TỔNG QUAN** (Tổng quan) · **BÁN HÀNG** (Đơn hàng, Lịch hẹn tư vấn,
  Khách hàng, Đối soát chuyển khoản) · **SẢN PHẨM & KHUYẾN MÃI** (Sản phẩm, Khuyến mãi, Flash Sale) · **NỘI DUNG**
  (Nội dung) · **HỆ THỐNG** (Tài khoản & phân quyền, Cài đặt). Mục không có quyền thì ẩn; nhóm rỗng thì ẩn tiêu đề.
- Mục đang mở: nền màu nhấn nhạt, chữ đậm; "Thu gọn" ở cuối danh sách (giữ trạng thái thu gọn trong localStorage như
  `use-sidebar-collapsed` của CN1N); dưới cùng là khối tài khoản: avatar chữ cái đầu, họ tên, vai trò, mũi tên mở menu
  (Trang cửa hàng, Đổi mật khẩu, Đăng xuất). Thu gọn chỉ còn biểu tượng + tooltip. Mobile: ngăn kéo.
- Thanh trên: tiêu đề trang + mô tả ngắn (dải nền nhạt như CN1N), chuông thông báo bên phải; bỏ khối tài khoản ở góc
  trên phải (đã chuyển xuống thanh bên).

## Dashboard `/admin`

- Hàng thẻ số liệu (4 thẻ, biểu tượng tròn màu, số lớn, dòng phụ, thanh tiến độ khi có tỷ lệ) và các khối biểu đồ
  recharts, chọn đúng loại theo dữ liệu:
  - Mọi người có quyền đơn hàng: đơn chờ xác nhận / đang giao / hoàn thành hôm nay, đơn cần hoàn tiền; biểu đồ cột đơn
    theo trạng thái; danh sách đơn mới nhất cần xử lý.
  - Quyền lịch hẹn: lịch hôm nay theo trạng thái (vòng tròn donut), lịch sắp tới.
  - `statistics.view` (quản trị viên): doanh thu 7 / 30 ngày (biểu đồ vùng), đơn theo ngày, cơ cấu doanh thu theo danh
    mục (donut), top sản phẩm bán chạy (thanh ngang), sắp hết hàng, khách mới.
- Dùng đúng số liệu API đang trả; khối nào API không có dữ liệu thì không vẽ (không bịa số).

## Trang danh sách (mọi module: đơn hàng, lịch hẹn, khách hàng, đối soát, sản phẩm, khuyến mãi, flash sale, nội dung, tài khoản)

Theo cách CN1N làm trang danh sách (đọc các trang trong `Test_QR/apps/web/src/app/(admin)/`):

- **Tối đa 4 thẻ số liệu, một hàng**, chỉ số quan trọng của module (đơn hàng: Chờ xác nhận, Đang giao, Cần hoàn tiền,
  Doanh thu / Hoàn thành hôm nay). Các con số còn lại nằm ở số đếm trên tab, không lặp thành thẻ.
- **Một cách lọc cho mỗi chiều dữ liệu, không trùng:** trạng thái chính là hàng tab có số đếm (bỏ ô chọn "Tất cả trạng
  thái" lặp lại); thanh công cụ một hàng gồm ô tìm kiếm + các ô chọn phụ + "Xoá lọc" (chỉ hiện khi đang lọc); lọc áp
  dụng ngay khi đổi (tìm kiếm có trễ ngắn), bỏ nút "Lọc" riêng; tham số nằm trên URL.
- **Đơn hàng có bộ lọc thanh toán riêng:** Đã thanh toán / Chưa thanh toán / Cần hoàn tiền (theo `paymentStatus`,
  `refundRequired` đang có trong API; thiếu tham số lọc ở BFF thì thêm), cùng phương thức thanh toán.
- Bảng vừa khung (không cuộn ngang từ 1024px), cột theo tỷ lệ, thông tin phụ dồn thành dòng phụ; thao tác nguy hiểm màu
  đỏ; nhãn trạng thái dạng chip gọn (không phải ô chọn to trong bảng — đổi trạng thái ở trang chi tiết).
- **Cột thao tác chỉ có biểu tượng** (không chữ) ở MỌI bảng: nút vuông 36px, `aria-label` + tooltip (`title`) nói rõ
  việc ("Sửa", "Ẩn sản phẩm", "Xoá", "Khoá tài khoản", "Gửi link đặt lại mật khẩu", "Xem chi tiết"...); nguy hiểm đỏ,
  khôi phục xanh lá, còn lại trung tính; nút bị khoá xám kèm tooltip lý do.

## Kiểm tra

- tsc + eslint; build Docker; đăng nhập admin và nhân viên trên trình duyệt (1440px, 390px): đúng module, đúng dashboard;
  link cũ `/staff/...` chuyển đúng; e2e backend đạt.
