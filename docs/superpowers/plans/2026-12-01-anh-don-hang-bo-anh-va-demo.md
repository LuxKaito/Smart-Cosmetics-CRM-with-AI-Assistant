# Ảnh trong đơn hàng, bộ ảnh sản phẩm, công cụ và dữ liệu demo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đơn hàng (admin, khách, trang thanh toán) hiện ảnh sản phẩm đúng dữ liệu; admin quản lý được cả bộ ảnh của sản phẩm; có Kafka UI và RedisInsight để demo luồng chạy ngầm ở local và production (qua SSH tunnel); có tài khoản khách đầy đủ dữ liệu cho demo, dữ liệu thử được dọn sạch, và kịch bản demo trên production.

**Architecture:** Ảnh trong đơn là ảnh chụp lại lúc đặt (`order_items.image_snapshot`), đơn cũ thiếu ảnh được bù một lần từ catalog (ảnh của đúng biến thể, không có thì ảnh đại diện). Bộ ảnh sản phẩm dùng API sẵn có (`images[]` thay cả bộ, ảnh đầu là ảnh đại diện). Kafka UI / RedisInsight chạy trong file compose riêng, chỉ nghe `127.0.0.1`, bật khi demo. Dữ liệu demo được tạo qua API thật (không ghi thẳng database) để mọi dịch vụ, Kafka và chatbot nhất quán.

**Thứ tự giao việc:** Task 1–3 cho một agent (frontend + catalog/order); Task 4–6 cho một agent khác (đều sửa `tools/deploy/*`, README, tài liệu deploy) chạy tuần tự; Task 7 sau khi 1–6 xong; Task 8 điều phối.

**Tech Stack:** NestJS Nx (catalog, order, bff; TypeORM, Jest), Next.js 16 + React 19 + React Query + zod 4, Docker Compose, kafbat/kafka-ui, redis/redisinsight, Node scripts trong `tools/`, Git Bash + `tools/deploy/lux.cmd`.

**Spec:** quyết định của người dùng ngày 01/12/2026 trong hội thoại (không có file spec riêng): bù ảnh đơn cũ — có; danh sách đơn admin — ảnh sản phẩm đầu + "+N sản phẩm"; giữ 400 khách mẫu KH0001–KH0400, dọn tài khoản thử; khách demo theo "cách 1"; công cụ demo qua SSH tunnel; demo trên máy của người dùng.

## Global Constraints

- Commit tiếng Anh Conventional Commits, KHÔNG có Co-Authored-By; agent không commit, không chạy git add/commit/stash/reset/checkout.
- Không `docker compose down -v`, không xoá volume, không in bí mật (.env, mật khẩu, token).
- Không sửa repo chatbot trừ khi task ghi rõ.
- Chữ giao diện tiếng Việt; nút thao tác trong bảng admin chỉ có biểu tượng (`IconActionButton`), xoá màu đỏ.
- Không bao giờ đụng tới khách mẫu KH0001–KH0400, tài khoản ADMIN/STAFF; script ghi dữ liệu luôn có `--dry-run` và in số dòng sẽ đổi.
- Công cụ demo không bao giờ mở cổng ra Internet; trên production chỉ `127.0.0.1` + SSH tunnel.
- Python trên Windows đổi LF→CRLF: dùng Edit tool; script `.sh` giữ LF.
- Khi một quyết định thay đổi, xoá văn bản / code đã lỗi thời theo (quy tắc "Remove stale text").

## Quy tắc nghiệp vụ

1. **Ảnh trong đơn = ảnh lúc đặt.** Hiển thị `imageSnapshot` của dòng đơn; không tra ảnh hiện tại của sản phẩm khi hiển thị (đơn là chứng từ). Không có ảnh → ô giữ chỗ có biểu tượng.
2. **Bù ảnh đơn cũ** chỉ cho dòng `image_snapshot` rỗng: nếu dòng có `variant_id` thì ảnh của biến thể đã mua (`product_variants.image_url`), không có thì ảnh đại diện sản phẩm (`product_images` `is_primary`, không có thì `sort_order` nhỏ nhất). Dòng không có `variant_id` (đa số đơn cũ) lấy thẳng ảnh đại diện. Dòng đã có ảnh giữ nguyên. Chạy lại không đổi gì thêm.
3. **Bộ ảnh sản phẩm:** ảnh đầu tiên là ảnh đại diện (thẻ sản phẩm, giỏ, chatbot, ảnh chụp vào đơn mới). Tối đa 20 ảnh (khớp `MAX_IMAGES` của catalog). Form chỉ gửi `images[]` khi bộ ảnh đã đổi, và gửi cả bộ theo đúng thứ tự, `image_url` = `images[0]`. Xoá hết ảnh phải được xác nhận. Ảnh của biến thể quản lý riêng ở bảng phân loại.
4. **Danh sách đơn admin:** ảnh sản phẩm đầu tiên + "+N sản phẩm" khi đơn có hơn một dòng.
5. **Dọn dữ liệu thử:** chỉ tài khoản email `@example.test`, mã khách > KH0400 hoặc không có mã, chỉ có role CUSTOMER, không thuộc file khách mẫu (quy tắc hiện có của `tools/dev/cleanup-test-data.mjs`). Chế độ xoá một email cụ thể (khách demo) bắt buộc ghi đúng email + `--confirm`, và vẫn từ chối tài khoản có role khác CUSTOMER hoặc mã ≤ KH0400.
6. **Khách demo đầy đủ dữ liệu** tạo qua API thật: đăng ký → người dùng bấm link xác thực trong Gmail → script đăng nhập và tạo dữ liệu. Đơn ở các trạng thái do nhân viên chuyển qua API nhân viên; thanh toán chuyển khoản bằng webhook SePay có chữ ký (công cụ giả lập). Không ghi thẳng database.

---

### Task 1 (frontend): ảnh sản phẩm trong đơn hàng và trang thanh toán

**Files:**

- Modify: `src/app/admin/orders/page.tsx` (danh sách đơn admin), `src/app/admin/orders/[code]/page.tsx` (chi tiết đơn admin), `src/components/orders/OrderDetail.tsx` + `src/app/account/orders/page.tsx` + `src/app/account/orders/[id]/page.tsx` (đơn của khách), `src/app/checkout/page.tsx` (tóm tắt đơn).
- Reuse: `src/components/admin/ui/ProductThumb.tsx` (đã có ô giữ chỗ khi `src` rỗng — kiểm tra; nếu chưa có thì thêm).
- Types: `src/services/orderService.ts` (`imageSnapshot`, checkout line `image`), `src/types/staff.ts`.

- [ ] Đọc dữ liệu thật trả về từ các API (danh sách đơn admin có `items[]` không; nếu danh sách admin không trả `items`, kiểm tra `StaffOrderResponseDto` / mapper backend và chỉ thêm trường cần cho ảnh đầu + số dòng, không trả cả mảng nặng).
- [ ] Danh sách đơn admin: cột đầu là `ProductThumb` của dòng đầu, dưới mã đơn ghi "+N sản phẩm" khi N > 0.
- [ ] Chi tiết đơn admin, chi tiết đơn khách, danh sách đơn khách, trang thanh toán: ảnh cạnh từng dòng; `alt` = tên sản phẩm.
- [ ] `npx tsc --noEmit`, eslint các file đổi; chụp ảnh trước/sau ở local.

### Task 2 (backend): bù ảnh cho dòng đơn cũ

**Files:** Create `tools/seed/order-image-backfill.js` + `tools/seed/order-image-backfill.test.js` (node:test, phần thuần: chọn ảnh theo quy tắc 2); nx target `order:seed-order-image-backfill`; README một dòng; chạy trên production theo mẫu `tools/deploy/upsert-policy.mjs` (container bff, `DB_HOST_ENV`).

- [ ] Test trước: hàm chọn ảnh (biến thể có ảnh → ảnh biến thể; biến thể không ảnh → ảnh đại diện; sản phẩm không ảnh → null; dòng đã có ảnh → bỏ qua).
- [ ] In thêm số dòng không có `variant_id` và số dòng không tìm được ảnh.
- [ ] Script: đọc `order_items` có `image_snapshot` rỗng (kèm `product_code`, `variant_id`), tra catalog_db theo lô, cập nhật order_db trong một transaction; `--dry-run` in số dòng sẽ đổi, số dòng không tìm được ảnh.
- [ ] Chạy dry-run local, chạy thật local; production: dry-run → thật (Task 8).

### Task 3 (frontend, backend test): bộ ảnh sản phẩm trong form admin

**Files:** Create `src/components/admin/product/ProductGallery.tsx` (+ logic thuần `productGallery.ts` và `productGallery.test.mjs`); Modify `src/components/admin/ProductForm.tsx`, `src/services/adminProductService.ts`, `src/types/admin.ts`. Backend: thêm spec cho `saveImages` trong `apps/catalog/src/app/modules/product/services/admin-product.service.spec.ts` nếu các trường hợp dưới chưa có test.

- [ ] Logic thuần (test trước): thêm (bỏ trùng, chặn quá 20), xoá, lên/xuống, đặt làm đại diện (đưa lên đầu), `changed(initial, current)`, `toPayload(list)` → `{ images, image_url: images[0] ?? "" }`.
- [ ] Đọc trước cách `ProductOverview` ghép ảnh biến thể vào bộ ảnh (khoảng dòng 100–107): nếu ảnh biến thể phải nằm trong `images` thì form không được cho xoá ảnh đang được biến thể dùng (khoá nút xoá kèm lý do).
- [ ] Component: lưới ảnh có nhãn "Ảnh đại diện" ở ảnh đầu; nút biểu tượng: đặt đại diện, lên, xuống, xoá (đỏ); thêm bằng tải tệp (`uploadImage`) hoặc dán URL; đủ 20 thì khoá nút thêm kèm lý do; xoá ảnh cuối cùng hỏi xác nhận.
- [ ] Form: nạp `images` từ chi tiết admin; chỉ gửi `images` khi `changed`; giữ hành vi cũ khi không đụng bộ ảnh.
- [ ] Backend spec: thay bộ ảnh giữ dòng cũ cùng URL, đổi thứ tự, đổi ảnh đại diện, xoá ảnh.
- [ ] Kiểm tra sau khi lưu: trang sản phẩm của khách hiện bộ ảnh mới (ghi lại nếu có cache trễ và cách làm mới), sự kiện sản phẩm vẫn phát (chatbot nhận ảnh đại diện mới).
- [ ] tsc, eslint, `node --test` các `*.test.mjs`, `npx nx test catalog`.

### Task 4 (backend): Kafka UI và RedisInsight

**Files:** Create `docker-compose.tools.yaml` (local, nối mạng `cosmetics-net` và mạng của chatbot), `docker-compose.tools.prod.yaml` (production, cùng mạng prod, chỉ `127.0.0.1`), `tools/deploy/demo-tools.sh` (`start|stop|status`, `--local` hoặc mặc định production qua SSH), cập nhật `tools/deploy/lux.cmd` (nhận `demo-tools`), `tools/deploy/tunnel.sh` (thêm `18080→8080`, `15540→5540`), `docs/deploy-production.md`, README.

- [ ] Liệt kê tên mạng Docker thật ở local và trên máy chủ trước khi viết compose. Mọi địa chỉ dùng TÊN CONTAINER (`cosmetics-kafka`, `cosmetics-redis`, `cosmetics-chatbot-redis`), không dùng tên dịch vụ `redis`/`postgres` vì trùng giữa hai stack. Redis của chatbot không nằm trên `cosmetics-chatbot-link`.
- [ ] Kafka UI (kafbat/kafka-ui): chỉ đọc (`KAFKA_CLUSTERS_0_READONLY=true`), bootstrap `kafka:19092` (local) / tên dịch vụ Kafka của prod; tra tài liệu image bằng context7 trước khi viết biến môi trường.
- [ ] RedisInsight: khai sẵn 2 kết nối (Redis backend, Redis chatbot) bằng biến môi trường được tài liệu RedisInsight hỗ trợ (tra docs); mật khẩu lấy từ `.env` / `.env.production` qua `${...}`, không ghi cứng.
- [ ] Giới hạn RAM, `restart: "no"` (chỉ bật khi demo), log rotation.
- [ ] Kiểm tra local: Kafka UI thấy các topic `order-created`, `order-status-changed`… và các consumer group `mail`, `ai-bridge`, catalog; RedisInsight thấy khoá `auth:*`. `docker compose ... config -q` cho cả hai file.

### Task 5 (backend): dọn dữ liệu thử trên local và production

**Files:** Modify `tools/dev/cleanup-test-data.mjs` (chế độ `--email <địa chỉ> --confirm`, theo quy tắc 5); Create `tools/deploy/cleanup-prod.sh` (mở SSH tunnel tới PostgreSQL backend/chatbot, Keycloak; đọc bí mật từ `.env.production` trên máy chủ qua SSH mà không in; gọi cleanup; chạy `forget_customer` trong container chatbot qua SSH) — đưa phần đang nằm ở scratchpad (`run-prod-cleanup.sh`) vào repo cho chuẩn.

- [ ] Test (node:test hoặc chạy thử có ROLLBACK): `--email` của khách mẫu / admin bị từ chối; thiếu `--confirm` chỉ chạy thử.
- [ ] Local: dry-run → in danh sách mã khách sẽ xoá → xoá thật.
- [ ] Sau mỗi lần xoá (cleanup trả tồn kho biến thể nhưng không tính lại giá sản phẩm): chạy tính lại giá (`tools/seed/variants-sellable.js`, trên production chạy trong container) rồi `resync-products`. Đưa hai bước này vào cuối `cleanup-prod.sh`.
- [ ] Production (Task 8): dry-run, báo người dùng số tài khoản, xoá thật.

### Task 6 (backend): tạo khách demo đầy đủ dữ liệu

**Files:** Create `tools/demo/seed-demo-customer.mjs` (+ README ngắn trong cùng thư mục).

Kịch bản (qua BFF `--url`, mặc định local; production `https://luxberry.id.vn`):

- [ ] Không dùng lời nhắc nhập từ bàn phím (shell không có stdin). Hai lệnh: `register` (đăng ký, in "mở Gmail bấm link xác thực", thoát) và `fill` (đăng nhập; nếu `EMAIL_NOT_VERIFIED` thì báo và thoát). Mật khẩu đọc từ biến môi trường `DEMO_PASSWORD` hoặc file quyền 600, không in, không lưu. Email dạng `ten+khach@gmail.com`, tên "Nguyễn Thị Lan" (tham số).
- [ ] Trước khi đăng ký: kiểm tra email đã có tài khoản trên môi trường đích chưa; có thì dừng và hướng dẫn dùng `cleanup ... --email --confirm`.
- [ ] Đăng nhập; thêm 2 địa chỉ giao hàng; 4 sản phẩm yêu thích; lưu 2 voucher đang chạy. Nếu không có voucher hoặc flash sale đang chạy: lệnh `prepare` (bằng tài khoản admin) tạo 1 voucher demo và 1 đợt flash sale ngắn hạn gắn biến thể còn hàng; in rõ để người dùng biết.
- [ ] Đơn 1 COD → nhân viên xác nhận → đang giao → đã giao → khách đánh giá 5 sao.
- [ ] Đơn 2 chuyển khoản → webhook SePay có chữ ký (`tools/dev/sepay-simulate.mjs` với số tiền đọc từ API thanh toán, không đọc DB) → đã thanh toán → nhân viên xác nhận.
- [ ] Đơn 3 COD chờ xác nhận; đơn 4 khách huỷ (có lý do).
- [ ] Đặt 1 lịch tư vấn tương lai; hỏi chatbot 3 câu (gợi ý theo da, đơn của tôi, routine) — bỏ qua mềm nếu chatbot hết hạn mức.
- [ ] Mọi bước in kết quả; dừng ở bước lỗi kèm mã lỗi; chạy lại được (bỏ qua bước đã xong khi phát hiện được).
- [ ] Kiểm tra trước: khách mẫu KH0001–KH0400 có đăng nhập được không (có tài khoản Keycloak không). Nếu có, ghi trong README tên một khách mẫu nhiều lịch sử để demo chatbot cá nhân hoá; nếu không, ghi rõ.

### Task 7 (ngoài git): kịch bản demo PDF + Word

**Files:** `Tai-lieu-hoc-du-an-LuxBerry\Kich-ban-demo-LuxBerry.pdf` + `.docx`, nguồn trong `Tai-lieu-hoc-du-an-LuxBerry\nguon\demo\` (dùng lại bộ dựng của giáo trình).

- [ ] Phần chuẩn bị: kiểm tra Gmail của người dùng đã có tài khoản trên production chưa (đã từng thử Google login); bật máy chủ, kiểm tra chatbot (hạn mức / Beeknoee), `lux demo-tools start`, `lux tunnel`, mở sẵn tab, tài khoản admin + khách demo, lệnh xem log nhiều dịch vụ.
- [ ] 7 màn: Kafka (đặt đơn → tin nhắn → thư Gmail; tắt `mail` ~1 phút → đơn vẫn đặt được, lag tăng → bật lại thư tới; một topic nhiều consumer group), Redis (khoá đăng nhập bằng tài khoản thử — tập dượt xem 429 nào xuất hiện vì giới hạn theo IP 10 lần/60 giây chạy cùng giới hạn 10 lần sai; bảo đảm sau màn này admin vẫn đăng nhập được, ví dụ dùng cửa sổ khác hoặc chờ 60 giây; thu hồi phiên), Saga (đặt quá tồn kho; huỷ đơn trả kho đúng biến thể), PRICE_CHANGED, SePay (tự xác nhận; gửi trùng; chữ ký sai), Chatbot (bảng luồng xử lý, Neo4j, đổi giá → chatbot cập nhật), Microservice (Swagger, log).
- [ ] Mỗi màn: mục tiêu, thao tác, câu nói, ảnh chụp kết quả mong đợi (chụp khi tập dượt), cách hồi phục nếu sai. Phần dự phòng: chạy bản local.
- [ ] Phần sau buổi demo: `lux demo-tools stop`, dọn khách demo (`cleanup-prod.sh --email … --confirm`), tắt máy chủ.

### Task 8 (điều phối): kiểm tra, tập dượt, đưa lên

- [ ] Local: build lại frontend/catalog/order nếu đổi; e2e `node tools/smoke/e2e.mjs`; bù ảnh; dọn thử; chụp ảnh trước/sau; tập dượt toàn bộ kịch bản.
- [ ] Commit theo task (frontend Task 1, 3; backend Task 2, 3-spec, 4, 5, 6) lên `develop/v2`, fetch trước khi push.
- [ ] Production: `lux deploy backend frontend`; bù ảnh dry-run → thật; dọn tài khoản thử dry-run → báo số lượng → thật; `lux demo-tools start` + `lux tunnel` → kiểm tra Kafka UI / RedisInsight; tạo khách demo (người dùng bấm link xác thực); tập dượt kịch bản một lần; dọn những gì tập dượt tạo ra (trừ khách demo); `lux demo-tools stop`.
- [ ] Gửi link PR; hướng dẫn người dùng các thao tác trên production.
