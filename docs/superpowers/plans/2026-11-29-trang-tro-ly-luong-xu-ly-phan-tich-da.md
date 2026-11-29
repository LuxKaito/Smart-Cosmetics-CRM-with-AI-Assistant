# Trang trợ lý, luồng xử lý và phân tích da theo từng bước

**Mục tiêu:** (1) Trang Phân tích da thành tiến trình từng bước rõ ràng, camera to, chữ ít và dễ hiểu.
(2) Khung chat mở rộng chuyển sang trang `/chatbot` dạng ứng dụng 3 cột, có cột "Luồng xử lý" và dòng
"Đã tra cứu N bước" trong từng tin trả lời. (3) Phân tích da dùng ngay trong trang trợ lý.

**Repo:** frontend (Next.js 15 App Router, React 18, Tailwind 3, lucide-react), backend BFF (NestJS, Node stream).
Chatbot không đổi: đã phát đủ sự kiện SSE `guard`, `tool_start{id,name,args}`, `tool_end{id,name,ok,ms}`,
`evaluator{kind,verdict}`, `final{answer,interrupted,usage,cost_usd,ms,run_id}`.

## Ràng buộc chung

- Không thêm thư viện mới (dùng `tailwindcss-animate` sẵn có cho hiệu ứng). Màu theo bảng màu khách: `#F999B7`,
  `#FFD4E1`, `#FFF7FA`, `#B14063`, chữ `#2B1B24` / `#7A6A70`.
- Chữ cho khách: câu ngắn, kiểu hướng dẫn, không thuật ngữ (không "landmark", "token"…).
- Chi phí, token, mã LangSmith chỉ cho nhân viên / quản trị. BFF xoá các trường đó khỏi sự kiện `final` khi người
  gọi không phải nhân viên, không chỉ ẩn trên giao diện.
- Giữ nguyên hành vi nghiệp vụ: đồng ý lưu ảnh mặc định không chọn, bản nháp bị huỷ thì xoá trên máy chủ, tối đa 3 ảnh.
- Responsive: điện thoại (≥360px), máy tính bảng, máy tính. Có `aria-*`, Esc đóng ngăn kéo/hộp thoại, tôn trọng
  `prefers-reduced-motion`.

## Sửa sau khi rà plan

- Quản trị / nhân viên không có mã khách nên chatbot thấy họ là khách vãng lai: xét quyền xem số liệu bằng
  `user.role` (admin, staff) ở `forward`, không bằng danh tính chatbot.
- Một trạng thái chat duy nhất: `ChatProvider` ở layout gốc giữ một `useChatbot`; khung nổi và trang `/chatbot` cùng
  dùng, nên chuyển trang giữa lượt đang trả lời không mất chữ, không mất luồng xử lý. Lịch sử tải lại từ máy chủ không
  có bước tra cứu (API không lưu) nên chỉ hiện chữ.
- Lọc SSE: giải mã bằng `StringDecoder` (ký tự tiếng Việt bị cắt giữa hai gói), nối bằng `pipeline` để lỗi lan đúng,
  bỏ header `content-length`. Upstream đã xin `accept-encoding: identity` nên luồng không nén.
- Ô ảnh: ảnh đã có hiện đúng góc do máy nhận ra (`photo.kind`); nhãn theo vị trí chỉ là gợi ý ở ô trống. Lời dẫn
  camera chọn theo góc còn thiếu, không theo số lần chụp. Rút gọn chữ nhưng giữ đủ các cảnh báo chức năng, câu về nơi
  ảnh được gửi và `CareNotice`.
- Bản nhúng: cuộn vùng chứa của chính nó thay vì `window`; ảnh khuôn mặt gửi trong chat mở luồng phân tích nhúng.

## Task 1 (backend): BFF lọc số liệu nội bộ khỏi luồng chat

- `apps/bff/src/app/modules/ai/utils/sse-field-filter.ts`: `createSseFieldFilter(event, fields)` trả `Transform`.
  Gom byte thành từng khung SSE (ngăn bởi dòng trống, chấp nhận `\n` và `\r\n`), khung có `event: <event>` thì đọc
  JSON ở các dòng `data:`, xoá `fields`, ghi lại; khung khác và phần dư cuối luồng chuyển nguyên.
- `ai-proxy.service.ts`: luồng SSE và danh tính không phải `staffUserId` thì
  `upstreamResponse.pipe(filter).pipe(response)` với `final` × `usage, cost_usd, run_id`.
- Test `sse-field-filter.spec.ts`: khung bị cắt giữa chừng, `\r\n`, khung không phải `final` giữ nguyên byte, JSON hỏng
  giữ nguyên, ping `:`.

## Task 2 (frontend): dữ liệu luồng xử lý trong `useChatbot`

- `chatbotService.ts`: `tool_start.args`, `tool_end.ms`, `final.usage|cost_usd|ms|run_id` (tuỳ chọn).
- `useChatbot.ts`: `turn: ChatTurn | null` (guard, tools[{id,name,args,status,ms}], evaluators, writing, final,
  interrupted) cho lượt gần nhất; mỗi tin trả lời mang `steps` và `totalMs` để vẽ dòng "Đã tra cứu".
- `src/lib/chatbot/traceLabels.ts`: tên công cụ theo lời khách (`toolLabel`), chi tiết (`toolDetail`), nhãn chấm lại.

## Task 3 (frontend): thành phần hiển thị

- `ToolSteps.tsx`: dòng "Đang tra cứu… / Đã tra cứu N bước trong X giây ▾" trong bong bóng, mở khi đang tra, gập khi
  bắt đầu trả lời.
- `TracePanel.tsx`: các bước Câu hỏi → Kiểm tra an toàn → Câu trả lời có sẵn → Trợ lý AI → từng công cụ → Kiểm tra
  câu trả lời → Trả lời; trạng thái xong / đang chạy / bỏ qua / dừng / lỗi; tổng thời gian. Khối "Số liệu nội bộ"
  (token, chi phí, mã theo dõi) chỉ khi người dùng là nhân viên / quản trị và sự kiện có số liệu.

## Task 4 (frontend): trang `/chatbot` dạng ứng dụng

- `app/chatbot/page.tsx`: cao đúng màn hình (`100dvh`), giữ Header, bỏ Footer.
- `ChatShell` bản `page`: Lịch sử | Trò chuyện | Luồng xử lý. Màn ≥1280px cột luồng nằm cạnh; nhỏ hơn thì ngăn kéo
  bên phải (điện thoại: tấm kéo từ dưới). Nút "Luồng xử lý" trên thanh tiêu đề.
- Khung nổi: nút phóng to → `router.push('/chatbot')` (cuộc trò chuyện tiếp tục nhờ mã lưu theo danh tính).
  Bỏ chế độ phủ toàn màn hình.

## Task 5 (frontend): Phân tích da theo từng bước + trong trang trợ lý

- Thanh tiến trình nối liền 3 bước (Chụp ảnh → Trả lời nhanh → Kết quả), bước xong có dấu tích.
- Bước ảnh: 3 ô ảnh lớn (ô đầu "Nhìn thẳng", hai ô sau "Thêm góc nghiêng, không bắt buộc"), 3 mẹo ngắn dạng biểu
  tượng, nút chính "Chụp ảnh" và phụ "Chọn ảnh có sẵn", ô lưu ảnh gọn một dòng.
- Camera: gần toàn màn hình, khung oval canh mặt, lời dẫn theo lượt ("Nhìn thẳng vào camera" → "Quay mặt sang trái" →
  "Quay mặt sang phải"), nút chụp tròn lớn, dải ảnh đã chụp, "Xong".
- Bước đang phân tích: ảnh có vệt quét; câu hỏi: tiến độ "Câu 1/3".
- `SkinStudio` thêm `variant="embedded"` (không có lịch sử, bố cục hẹp) và `onResult(analysis)`.
- Trang trợ lý: "Phân tích da bằng ảnh" mở phân tích ngay trong cột giữa; xong thì thêm thẻ kết quả vào cuộc trò
  chuyện (loại da, vấn đề chính, link báo cáo) và nút "Tư vấn theo kết quả này" gửi tóm tắt cho trợ lý (khách vãng lai
  cũng dùng được vì nội dung nằm ngay trong câu hỏi).

## Kiểm tra

- BFF: `npx jest apps/bff/src/app/modules/ai` ; `npx nx run bff:build` (`--parallel=1`).
- Frontend: `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- Thực tế (Playwright): khách vãng lai hỏi sản phẩm → cột luồng sáng từng bước, Network không có `cost_usd`; tài
  khoản nhân viên thấy số liệu; phân tích da trên 390px và 1440px; nút phóng to sang `/chatbot` giữ cuộc trò chuyện.
- Commit tiếng Anh theo Conventional Commits, không có dòng Co-Authored-By.
