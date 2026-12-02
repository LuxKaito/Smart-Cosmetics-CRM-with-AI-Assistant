# Khách demo đầy đủ dữ liệu

`seed-demo-customer.mjs` tạo dữ liệu cho một tài khoản khách qua API thật của BFF (không ghi thẳng database), nên Kafka,
thư, catalog, chatbot đều nhất quán. Mặc định BFF local (`http://localhost:3300`); máy chủ: thêm `--url https://luxberry.id.vn`.

Mật khẩu của khách đọc từ `DEMO_PASSWORD` hoặc tệp `DEMO_PASSWORD_FILE` (một dòng, `chmod 600`, vd.
`~/.luxberry-deploy/demo-password`); không in, không lưu. Nhân viên / quản trị: `SEED_STAFF_*` / `SEED_ADMIN_*` của `.env`
(máy chủ dùng cùng tài khoản: Keycloak nạp từ local). Không có lời nhắc nhập từ bàn phím.

| Lệnh                                                   | Việc làm                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepare`                                              | Quản trị viên: bảo đảm có 2 voucher đang chạy (tạo / bật lại `DEMOLUX10`, `DEMOGIAM30K`) và một đợt flash sale đang chạy (tạo đợt `--hours 3` gắn một biến thể còn hàng). In rõ những gì đã tạo.                                                                                                                          |
| `register --email <địa chỉ> [--name "Nguyễn Thị Lan"]` | Tuỳ chọn (màn đăng ký trực tiếp). Dừng nếu email đã có tài khoản; đăng ký rồi nhắc mở hộp thư bấm link xác thực. `--mailpit`: bản local, tự xác thực qua Mailpit.                                                                                                                                                         |
| `fill --email <địa chỉ> [--no-chat] [--dry-run]`       | Đăng nhập tài khoản đã có, từ chối ADMIN/STAFF và khách mẫu KH0001–KH0400, rồi tạo: 2 địa chỉ, 4 yêu thích, 2 voucher trong ví, đơn 1 COD đã giao + đánh giá 5 sao, đơn 2 chuyển khoản đã thanh toán (webhook SePay có chữ ký) và đã xác nhận, đơn 3 COD chờ xác nhận, đơn 4 khách huỷ, 1 lịch tư vấn, 3 câu hỏi chatbot. |

`fill` chạy lại được: phần đã có thì bỏ qua và in ra (đơn nhận ra nhờ ghi chú `Dữ liệu demo · đơn N`; giỏ hàng đang có sản
phẩm thì dừng để không mua lẫn). Mã thoát: 2 chưa xác thực email, 3 sai mật khẩu / email đã có tài khoản, 4 tài khoản bị
từ chối.

## Lịch sử đơn 3 tháng và số liệu Tổng quan

- `tools/seed/order-history-normalize.js [--apply]` (một lần, sau `order:seed`): đơn mẫu theo đúng chức năng hiện có, chỉ
  COD (60%) và SePay (40%); "Đã trả hàng" (không có chức năng nào tạo ra) thành huỷ khi đang giao, đơn SePay của nhóm đó
  ghi "Đã hoàn tiền"; thanh toán, payments, lịch sử trạng thái đủ từng bước, dòng chuyển khoản SePay như webhook thật.
  Bản sao đơn bên chatbot cập nhật bằng `resync-orders` của ai-bridge.

- `demo-order-history.js --email <địa chỉ> [--apply]` (sau `fill`): thêm 11 đơn lịch sử cho khách demo, 2 đơn tháng cách
  đây 3 tháng, 3 đơn tháng kế, 6 đơn tháng trước (COD và chuyển khoản xen kẽ, một đơn COD khách huỷ, còn lại đã giao, đủ
  lịch sử trạng thái), lùi ngày tạo tài khoản về trước đơn đầu tiên. Ghi thẳng order_db như đơn mẫu: không gửi thư, không
  trừ kho, không đẩy sang chatbot. Đơn ghi chú `Dữ liệu demo · lịch sử N`; đã có thì không làm gì.
- `tools/seed/order-dates-shift.js [--apply]` (`npx nx run order:seed-order-dates-shift`): dời 1.429 đơn mẫu cùng một số
  ngày để đơn mới nhất cách hiện tại hơn 26 giờ (ngoài cửa sổ phát lại sự kiện ban đêm). Chạy lại trước mỗi buổi demo.
- `tools/seed/stock-restock.js [--apply]` (một lần, `--force` chạy lại): đặt lại tồn kho phân loại đang bán như cửa hàng
  đang hoạt động (khoảng 4% hết, 8% sắp hết; phân loại đang đủ hàng giữ nguyên), tính lại tổng tồn và giá sản phẩm. Dữ
  liệu nguồn có gần một nửa phân loại tồn 0. Chạy xong: `resync-products` của ai-bridge.
- Ngưỡng "Bán chạy" (Cài đặt → Khách hàng & kho) đặt theo số đã bán nhập từ dữ liệu nguồn: 3.000 (khoảng 260 sản phẩm,
  11%); ngưỡng 10 mặc định làm gần như mọi sản phẩm thành bán chạy.
- Máy chủ: `bash tools/deploy/demo-data.sh normalize [--apply]`, `bash tools/deploy/demo-data.sh shift-dates [--apply]`,
  `bash tools/deploy/demo-data.sh restock [--apply]` và
  `bash tools/deploy/demo-data.sh history --email <gmail> [--apply]` (chạy trong container bff qua SSH; PowerShell / cmd:
  `tools\deploy\lux demo-data …`). Sau normalize / shift-dates / history, ghi lại bản sao đơn của chatbot:
  `ssh luxberry 'docker exec cosmetics-ai-bridge node main.js resync-orders'`.
- Không có `--apply` thì chỉ in kế hoạch.

## Tài khoản của người dùng (Gmail thật)

1. Người dùng tự đăng ký trên web và bấm link xác thực trong Gmail. Tài khoản tạo bằng "Đăng nhập bằng Google" chưa có mật
   khẩu: vào Đăng nhập → "Quên mật khẩu" để đặt.
2. Ghi mật khẩu vào `~/.luxberry-deploy/demo-password` (`chmod 600`).
3. Máy chủ: lấy khoá ký webhook của máy chủ (`docs/deploy-production.md`, mục "Khách demo"), rồi
   `prepare --url https://luxberry.id.vn` và `fill --email <gmail> --url https://luxberry.id.vn`, rồi
   `bash tools/deploy/demo-data.sh history --email <gmail> --apply`.
4. Dọn sau buổi demo: `bash tools/deploy/cleanup-prod.sh --email <gmail> --confirm` (local:
   `node tools/dev/cleanup-test-data.mjs --email <địa chỉ> --confirm`, rồi tính lại giá như README).

## Khách mẫu để demo chatbot cá nhân hoá

400 khách mẫu KH0001–KH0400 (email `khNNNN@example.test`) có tài khoản Keycloak, email đã xác thực, mật khẩu chung
`SEED_CUSTOMER_PASSWORD` của `.env` (đã thử đăng nhập được ở local). Nhiều lịch sử nhất: KH0332 Phạm Kim Quyên
(`kh0332@example.test`), KH0248 Võ Thu Trâm, KH0276 Bùi Hồng Ly — mỗi khách 15 đơn. Đây là khách mẫu: chỉ xem / hỏi
chatbot, không dùng làm khách demo của `fill` (script từ chối).
