# Đồng bộ toàn bộ chức năng, module tin tức và tài liệu hướng dẫn: kế hoạch

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Mọi màn hình của frontend_v2 chạy đúng theo API và quy tắc nghiệp vụ của các microservice; module tin tức quản lý được bằng trình soạn thảo thật; toàn bộ hệ thống (backend, frontend, chatbot) được test lại; có tài liệu PDF hướng dẫn từng module kèm ảnh giao diện, sơ đồ luồng và giải thích công nghệ.

**Architecture:** Không đổi kiến trúc: frontend chỉ gọi BFF; BFF gọi các dịch vụ qua TCP/gRPC; quy tắc nghiệp vụ nằm ở backend (frontend chỉ hiển thị những thao tác backend cho phép, lấy nhãn từ một nguồn). Nội dung bài viết lưu HTML đã làm sạch ở catalog.

**Tech Stack:** Next.js 15, React 18, react-hook-form + zod (đã có), **Tiptap 3** (`@tiptap/react`, `starter-kit`, `extension-image`, `extension-link`; peer React 17–19), **sanitize-html** ở catalog (lọc khi ghi), **sanitize-html** cả ở frontend (lọc lại khi hiển thị trong server component, cùng allow-list; không dùng isomorphic-dompurify vì cần jsdom trong bản build `standalone`), NestJS 11, Playwright (chụp ảnh), Chrome headless (in PDF).

**Nguồn:** báo cáo rà soát ngày 2026-11-28 (đồng bộ frontend ↔ BFF; module tin tức, ảnh; giao diện), `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.html` bản 2.1.

## Global Constraints

- Không commit khi chưa được yêu cầu; snapshot `refs/backup/<tên>` trước mỗi gói việc.
- Frontend: đọc `AGENTS.md` và `docs/frontend-rules/*` trước khi sửa; cập nhật PAGE_MAP / COMPONENT_MAP / CHANGE_LOG khi thêm hoặc đổi route, component. Thụt lề 4 dấu cách, nháy kép (như code hiện có). Chỉ thêm dependency đã nêu trong kế hoạch này.
- Backend: theo `docs/superpowers/plans/2026-11-26-dot-2-huong-dan-chung.md`; mỗi thay đổi có unit test; `npx nx run-many -t lint test build -p <dự án>` xanh.
- Quy tắc nghiệp vụ là của backend: frontend không tự "cho phép" thao tác mà backend từ chối.
- Không in bí mật trong `.env`. Thử chat thật ít lượt (tốn tiền LLM).
- Không sửa các mục "chờ chốt" ở phần 3: chỉ liệt kê.

---

## 1. Gói việc

### WP1 — Module tin tức, banner, ảnh (catalog + BFF + frontend)

**Backend (apps/catalog, libs/interfaces, apps/bff, apps/media)**

- [ ] Cột `content_format` (`TEXT` | `HTML`, mặc định `TEXT` cho bài cũ; bài tạo/sửa bằng trình soạn mới là `HTML`). TypeORM đang `synchronize` ở môi trường phát triển: thêm cột có default, không phá dữ liệu.
- [ ] Làm sạch HTML khi ghi bằng `sanitize-html` (allow-list: p, h2, h3, ul, ol, li, strong, em, u, s, a[href http(s) hoặc `/`, rel, target], img[src http(s) hoặc `/`, alt], blockquote, br, hr; bỏ mọi thuộc tính khác và `style`), trong `normalizePostInput`. Unit test: `<script>`, `onerror`, `javascript:` bị loại.
- [ ] Cho phép xoá ảnh bìa khi sửa (`thumbnailUrl: null` = xoá, thiếu trường = giữ).
- [ ] Danh sách bài (admin và công khai) không trả `content`; thêm `GET /admin/content/posts/:id` (catalog + BFF, quyền `content.update`) để form sửa nạp đủ nội dung (route công khai theo slug chỉ trả bài đã xuất bản).
- [ ] Unit test: HTML do Tiptap sinh ra (đoạn, tiêu đề, danh sách, liên kết, ảnh) đi qua allow-list giữ nguyên.
- [ ] Trường SEO tuỳ chọn `metaDescription` (≤ 300 ký tự); `slogan`, `detailImages` có trong DTO trả về chi tiết.
- [ ] Giới hạn tải ảnh thống nhất 5 MB ở BFF và media (`MEDIA_UPLOAD_MAX_BYTES`), chỉ jpeg/png/webp/gif.

**Frontend admin (`/admin/content`)**

- [ ] `ContentPostForm` viết lại bằng react-hook-form + zod (giống `ProductForm`), trình soạn **Tiptap** (đậm, nghiêng, tiêu đề H2/H3, danh sách, trích dẫn, liên kết, chèn ảnh bằng `uploadImage(folder="content")`), slug tự sinh từ tiêu đề (bỏ dấu tiếng Việt) và sửa tay được, ảnh bìa (tải lên, dán URL, **xoá**), mô tả ngắn, slogan, `metaDescription`, trạng thái nháp/xuất bản. Cảnh báo khi đóng form mà chưa lưu; hộp thoại có `role="dialog"`, Esc, khoá cuộn.
- [ ] Danh sách: ô tìm theo tiêu đề (backend đã hỗ trợ `search`), nút "Xem trên trang" cho bài đã xuất bản.
- [ ] `ContentBannerForm` chuyển sang react-hook-form + zod, kiểm tra `linkUrl`, tiêu đề không bắt buộc (khớp backend). `ImageUploadField` chỉ nhận `image/jpeg,image/png,image/webp,image/gif`.
- [ ] Trang công khai của tin tức render động (`dynamic = "force-dynamic"`, fetch `no-store`), bỏ `revalidate` và `generateStaticParams` theo file tĩnh: admin gỡ hay sửa bài có hiệu lực ngay; build image không cần BFF.

**Frontend công khai**

- [ ] Bỏ dữ liệu cứng làm phương án dự phòng cho bài viết và banner: API là nguồn duy nhất; bài không có (404) → `notFound()`; API lỗi → trạng thái lỗi/rỗng rõ ràng, không hiện bài cũ. Xoá `luxberryBlogs.json`, `luxberryReviews.json` khỏi luồng hiển thị (giữ file vì lệnh `catalog:seed-content` đọc chúng).
- [ ] Bài `HTML`: hiển thị HTML đã lọc lần hai bằng sanitize-html (server component), kiểu chữ thống nhất; bài `TEXT` giữ bộ hiển thị cũ. Hiện ảnh bìa và slogan ở trang chi tiết.
- [ ] `generateMetadata` cho trang danh sách và chi tiết (tiêu đề, mô tả, ảnh OG); root layout dùng mẫu tiêu đề `%s | LuxBerry`.
- [ ] Danh sách bài có phân trang thật (nút "Xem thêm" tải trang tiếp).
- [ ] `BrandStrip` dùng banner `BRAND` từ API (giống `HeroBanners`).
- [ ] Phần "Góc làm đẹp" trên trang chủ nằm trong `HomePage.tsx` (thuộc WP3): WP3 gỡ dự phòng tĩnh ở đó theo cùng quy tắc (API là nguồn duy nhất).

### WP2 — Đơn hàng: quy tắc nghiệp vụ khớp backend (frontend)

- [ ] Một nguồn nhãn duy nhất cho trạng thái đơn và phương thức thanh toán (`components/orders/orderStatus.ts`), khớp `order-state.util.ts` và `order.enum.ts`; staff, admin, khách dùng chung (badge màu thống nhất). Đối chiếu cả bảng `CHATBOT_ORDER_STATUS` của ai-bridge (nhãn trợ lý đọc cho khách); lệch thì báo, không tự đổi dữ liệu đã đồng bộ.
- [ ] Thao tác nhân viên theo đúng bảng chuyển trạng thái của backend: không xác nhận/huỷ đơn `PENDING_PAYMENT`; "Từ chối" đơn chờ xác nhận gọi `PATCH /staff/orders/:id/reject`; huỷ bắt buộc nhập lý do trong hộp thoại (không `prompt`, không lý do cứng).
- [ ] Khách chỉ thấy nút huỷ ở `PENDING_PAYMENT` / `PENDING_CONFIRMATION`.
- [ ] Hiện `refundRequired` (cảnh báo cần hoàn tiền tay), `cancelReason`; dòng thời gian đơn dựng từ `statusHistory` của backend.
- [ ] Hết hạn thanh toán: nhận `FAILED` + `paymentFailureReason = PAYMENT_EXPIRED` (bỏ nhánh `EXPIRED` không tồn tại).
- [ ] Bộ đếm `RETURNED` ở trang đơn nhân viên; `unavailable` của trang tổng quan admin/nhân viên hiện cảnh báo "không lấy được số liệu …" thay vì số 0.
- [ ] Admin vào được màn hình đơn hàng (quản trị có đủ quyền nhân viên): cho vai trò ADMIN vào khu `/staff` và thêm liên kết từ sidebar admin.

### WP3 — Sản phẩm: số liệu thật và bộ lọc từ backend

- [ ] Bỏ số liệu giả trên thẻ sản phẩm (sao, số đánh giá, "đã bán/tháng"): dùng `rating`, `review_count`, `sold_count` của API; thiếu thì không hiện.
- [ ] API công khai `GET /products/filters` (catalog: thương hiệu, loại da kèm số lượng, chỉ sản phẩm đang bán) thay `data/productFilters.ts`.
- [ ] Form sản phẩm admin: thương hiệu, danh mục cấp 1–4, loại sản phẩm chọn từ `GET /admin/products/options` (vẫn cho nhập mới); tồn kho đổi bằng `PATCH /admin/products/:id/stock` (cộng/trừ), không ghi số tuyệt đối.
- [ ] Xoá code chết gọi API không tồn tại (`createProduct`/`updateProduct`/`deleteProduct` trong `productService.ts`).

### WP4 — Lớp gọi API và chi tiết chung (frontend)

- [ ] Toast hiện 4 giây (hiện 1 giây).
- [ ] Lời gọi `/ai/*` khi token hết hạn: **thử trước** (cookie access hỏng + refresh hợp lệ) xem BFF trả 401 hay coi là khách vãng lai. Trả 401 → làm mới phiên một lần rồi gọi lại như `apiClient`; coi là khách → sửa phía BFF để trả 401 cho token hết hạn (không lặng lẽ thành khách).
- [ ] `RevenueChart` in "đ"; câu kỹ thuật "Chưa có dữ liệu danh mục từ CSDL" đổi thành câu cho khách.
- [ ] Gỡ lớp đọc snake_case cũ trong `adminContentService` / `adminPaymentService` (DTO đã camelCase).

### WP5 — Test toàn hệ thống

- [ ] Backend: `npx nx run-many -t lint test build --all`; `node --test tools/seed/*.test.js`.
- [ ] Chatbot: `pytest tests/unit` (ghi lại bài test dataset đánh giá đã biết là lỗi do dữ liệu), `ruff`.
- [ ] Frontend: `npm run lint`, `npx tsc --noEmit`, `npm run build`.
- [ ] e2e (`tools/smoke/e2e.mjs`) thêm: admin tạo bài HTML có `<script>` → công khai không có script; gỡ xuất bản → trang chi tiết 404; banner BRAND hiện ở API công khai; nhân viên không xác nhận được đơn chờ thanh toán (backend từ chối, giao diện không có nút).
- [ ] Playwright đi qua mọi trang (cũng là bước chụp ảnh cho WP6): trang nào lỗi console hoặc trắng thì sửa.

### WP6 — Tài liệu hướng dẫn PDF

- [ ] `tools/docs/capture-screens.mjs`: đăng nhập admin, nhân viên bằng API (mật khẩu đọc từ `.env`, không in), khách thử bằng tài khoản e2e; chụp mọi module vào `docs/huong-dan/anh/`.
- [ ] `tools/docs/guide-data.mjs` + `build-guide.mjs`: bìa, kiến trúc tổng quan, chương công nghệ (là gì / làm gì trong LuxBerry), mỗi module một trang: ảnh giao diện, sơ đồ luồng dạng thẻ bước có màu theo bên tham gia (khách, frontend, BFF, dịch vụ, hạ tầng, chatbot, bên ngoài), dòng ngắn "công nghệ dùng để làm gì". Chữ vừa đủ, không dồn chữ.
- [ ] Xuất `docs/huong-dan/huong-dan-he-thong.pdf`; xem lại từng trang (ảnh có, sơ đồ không tràn).

### WP7 — Danh sách giao diện chưa đồng bộ để chốt

- [ ] `docs/frontend-rules/UI_BACKLOG.md`: các mục giao diện chưa thống nhất (phần 3) kèm vị trí và mức độ, để người dùng chốt.

### WP8 — Quy ước đặt tên thống nhất (Docker và code)

Hiện trạng Docker: project compose `cosmetics-provider`, `cosmetics-apps`, `smart-cosmetics-chatbot`, `frontend_v2`; container `cosmetics-bff` nhưng `smart-cosmetics-chatbot-api-1`; mạng `smart-cosmetics-net` và `cosmetics-chatbot-link`; image `cosmetics/bff:local`, `smart-cosmetics-chatbot-api`, `frontend_v2-frontend`.

Quy ước (tiền tố chung `cosmetics`, kebab-case, đã chiếm đa số):

| Loại            | Mẫu                                                        | Ví dụ                                                                                     |
| --------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Project compose | `cosmetics-<nhóm>`                                         | `cosmetics-provider`, `cosmetics-apps`, `cosmetics-chatbot`, `cosmetics-frontend`         |
| Container       | `cosmetics-<dịch vụ>`; dịch vụ của chatbot thêm `chatbot-` | `cosmetics-bff`, `cosmetics-chatbot-api`, `cosmetics-chatbot-neo4j`, `cosmetics-frontend` |
| Image tự build  | `cosmetics/<tên>:local`                                    | `cosmetics/bff:local`, `cosmetics/chatbot-api:local`, `cosmetics/frontend:local`          |
| Mạng            | `cosmetics-<vai trò>`                                      | `cosmetics-net` (thay `smart-cosmetics-net`), `cosmetics-chatbot-link`                    |
| Volume          | tự sinh `<project>_<tên>`                                  | `cosmetics-chatbot_neo4j_data`                                                            |

- [ ] Sửa compose của 3 repo, `tools/dev/shop.mjs`, `tools/dev/tunnel-url.mjs`, các script đo/kiểm tra, README, tài liệu thiết kế.
- [ ] **Dữ liệu chatbot:** đổi project `smart-cosmetics-chatbot` → `cosmetics-chatbot` đổi tên volume. Dừng chatbot, sao chép `smart-cosmetics-chatbot_{neo4j_data,postgres_data,hf_cache}` sang volume tên mới bằng một container tạm, kiểm tra số dòng/số node khớp, rồi mới chạy. **Giữ volume cũ** (không xoá) tới khi người dùng đồng ý.
- [ ] Mạng `smart-cosmetics-net` đổi tên: các container được tạo lại; volume của hạ tầng và ứng dụng không đổi (tên project giữ nguyên).
- [ ] Code: rà các nhóm tên (biến môi trường, topic và consumer group Kafka, pattern TCP, database và vai trò PostgreSQL, tên file và thư mục, script npm và target Nx, cổng) theo quy ước trong `docs/quy-uoc-dat-ten.md` (tạo mới). Đổi những gì an toàn (không đụng dữ liệu đã lưu); những gì đổi sẽ ảnh hưởng dữ liệu hoặc hệ thống bên ngoài (tên database, topic Kafka đang có offset, vai trò PostgreSQL của chatbot, mẫu SePay) thì liệt kê để chốt.

## 2. Thứ tự và phân công

WP1, WP2, WP3 chạy song song (file không chồng nhau: WP1 giữ `BrandStrip`, nội dung, ảnh; WP3 giữ `HomePage`, thẻ và trang sản phẩm; WP2 giữ đơn hàng, nhân viên, tổng quan). WP4 do người điều phối làm, cùng lúc một agent chỉ đọc rà tên trong code cho WP8. Khi WP1–WP4 xong (không còn ai build/khởi động lại container) mới làm phần Docker của WP8. Sau đó WP5 → WP6 → WP7.

**Luật cho các agent chạy song song:** không chạy e2e, không `npm run build` tại chỗ của frontend, không kiểm tra trên trình duyệt (cổng 3000 do container frontend giữ, e2e chạy song song lỗi vì giới hạn đăng nhập và tồn kho); kiểm tra bằng `npm run lint`, `npx tsc --noEmit`, unit test. Agent chỉ báo các dòng cần ghi vào PAGE_MAP / COMPONENT_MAP / CHANGE_LOG, người điều phối ghi một lần. Người điều phối chạy một lượt e2e + Playwright sau WP1–WP4, rồi WP8 (đổi tên Docker), rồi WP5 đầy đủ.

**WP6 bổ sung:** che hoặc lọc dữ liệu cá nhân trước khi chụp (`/admin/users`, `/staff/customers` lọc về tài khoản thử; trang QR che số tài khoản ngân hàng); xem lại từng trang PDF bằng ảnh chụp Playwright ở chế độ in; dựng trọn 1 module trước, xem kết quả rồi mới làm các module còn lại.

**WP8 bổ sung:** gỡ project chatbot cũ bằng `docker compose down` **không** `-v`; thêm `container_name` cho dịch vụ chatbot; xem `docker system df` trước khi sao chép volume. "An toàn để đổi" = không có trạng thái đã lưu và không có hợp đồng với bên ngoài; phần còn lại chỉ liệt kê.

## 3. Chờ chốt (chỉ liệt kê, không làm)

Từ báo cáo giao diện: kiểu ô nhập và nút khác nhau giữa các form; màu chữ lỗi; ba kiểu thông báo (toast, chữ đỏ, `window.confirm`); hộp thoại admin thiếu Esc/khoá tiêu điểm; bố cục admin và nhân viên khác nhau; thẻ thống kê hai kiểu; định dạng giá và ngày không thống nhất; route trùng (`/orders` và `/account/orders`, `/change-password`); tên thương hiệu "SMART COSMETICS" ở trang `verify-otp` (trang còn sót); điểm ngắt responsive rời rạc; 1551 mã màu viết cứng, token màu không dùng; component trùng/chết; bảng admin chép lại ở 9 trang. Về nghiệp vụ: mục "Flash sale" trang chủ (đồng hồ đếm ngược nhưng backend không có khái niệm flash sale: giữ, đổi tên, hay làm flash sale thật), thư viện ảnh (liệt kê, xoá ảnh không dùng), liên kết email nhận lịch hẹn cho khách cũ (API `/ai/account/email` đã có), lưu vai trò và phòng ban người dùng trong một lần gọi.
