# Thanh toán chuyển khoản SePay: đối soát, chuyển thiếu, hoàn tiền — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Luồng tiền chuyển khoản của LuxBerry có đầu có cuối: mọi khoản tiền về đều có chỗ (khớp đơn / chờ / cần hoàn / đã hoàn / bỏ qua), mọi khoản phải hoàn có mã và có người hoàn, nhân viên và khách nhìn thấy đủ mã để tra soát với ngân hàng.

**Architecture:** Giữ nguyên thiết kế đang tốt (HMAC + API key ở BFF, chống ghi trùng theo `sepay_id` trong transaction, khoá đơn trước thanh toán sau, mã DH/LB sinh từ sequence, không mở lại đơn đã huỷ). Thêm bảng `refunds` trong order_db, liên kết `bank_transfers.order_id`, gia hạn giữ hàng một lần khi khách đã chuyển một phần, mở rộng API đối soát và chi tiết đơn.

**Tech Stack:** NestJS 11 (TCP, TypeORM synchronize), Next.js 15 + React Query, PostgreSQL.

**Spec:** báo cáo so sánh Test_QR ↔ LuxBerry ngày 29/11/2026 (Test_QR chỉ để tham khảo; nghiệp vụ "tài trợ gói" không áp dụng) và yêu cầu "luồng nghiệp vụ và giao diện hợp lý, đúng chuẩn logic" của chủ dự án.

## Global Constraints

- Không đổi định dạng mã đang có: mã đơn `DH` + 6 số (sequence `order_code_seq`), mã thanh toán / nội dung chuyển khoản `LB` + 6 số của mã đơn.
- Mã hoàn tiền mới: `HT` + 6 số, sinh từ sequence `refund_code_seq` (giống `order_code_seq`).
- Không mở lại đơn đã huỷ / hết hạn (kho đã trả). Tiền về muộn → hoàn tiền.
- Không tự động chuyển tiền trả khách: hoàn tiền do nhân viên chuyển ở ngân hàng rồi ghi lại mã tham chiếu của lệnh chuyển trả.
- Thời gian giữ hàng lấy từ cài đặt (`payment.holdMinutes`), không viết cứng.
- Quyền: xem/thao tác đối soát và hoàn tiền dùng `PERMISSION.PAYMENT_RECONCILE` đã có.
- Không phá dữ liệu đang có: cột mới đều nullable hoặc có mặc định; `orders.refund_required` giữ lại (đồng bộ theo trạng thái hoàn tiền).
- KHÔNG thêm giá trị mới vào `orders.payment_status` / `order_status` (ai-bridge chép sang chatbot, frontend rẽ nhánh theo chúng). "Cần hoàn" / "Đã hoàn" suy ra từ bảng `refunds`.
- `bank_transfers.status` chỉ nói "tiền đã đi đâu": khoản đã ghi tiền vào đơn (MATCHED) giữ MATCHED mãi; việc còn treo thể hiện ở `refunds.status`, view "Cần xử lý" suy ra từ đó.
- Refund không được tạo trùng (saga chạy lại, SePay gửi lại webhook): unique partial index `refunds(bank_transfer_id) WHERE bank_transfer_id IS NOT NULL`, và mỗi đơn tối đa một refund `ORDER_CANCELLED` có status REQUIRED.
- Khoá ngoại: `refunds.order_id` ON DELETE CASCADE; `bank_transfers.order_id` ON DELETE SET NULL. Cập nhật `tools/dev/cleanup-test-data.mjs` xoá cả `bank_transfers` gắn theo `order_id` và `refunds`.
- Chỉ tiền SePay đã thực nhận (`paid_amount`) mới được hoàn; đơn COD chưa giao không phát sinh hoàn tiền.

## Các loại mã (sau khi làm)

| Mã                          | Ví dụ            | Sinh         | Hiện ở                                                                                    |
| --------------------------- | ---------------- | ------------ | ----------------------------------------------------------------------------------------- |
| Mã đơn                      | DH001430         | sequence     | khách, nhân viên, email, hoá đơn                                                          |
| Mã thanh toán (nội dung CK) | LB001430         | từ mã đơn    | trang QR, email đặt đơn, **chi tiết đơn khách + nhân viên, email đã thanh toán, hoá đơn** |
| Mã giao dịch SePay          | 92704            | SePay        | **đối soát, chi tiết đơn nhân viên**                                                      |
| Mã tham chiếu ngân hàng     | FT26333xxxx      | ngân hàng    | đối soát, **chi tiết đơn khách + nhân viên, email đã thanh toán, hoá đơn**                |
| Mã hoàn tiền                | HT000001         | sequence mới | **đối soát, chi tiết đơn khách + nhân viên**                                              |
| Mã tham chiếu lệnh hoàn     | (nhân viên nhập) | ngân hàng    | chi tiết hoàn tiền                                                                        |

## Luồng nghiệp vụ (đích)

1. Khách đặt đơn SePay → `payments` PENDING, `due_at = now + holdMinutes`, giữ hàng.
2. Webhook SePay (đã xác thực, chống trùng):
   - tiền ra → IGNORED/`OUTGOING`; sai tài khoản nhận mà **có mã** → UNMATCHED/`OTHER_ACCOUNT` (không bỏ qua lặng lẽ); số tiền 0 → IGNORED/`ZERO_AMOUNT`.
   - nhận mã: cấm CHỮ CÁI đứng trước tiền tố (`(?<![A-Z])LB(d{6,})(?!d)`) để `…123456LB001430` vẫn khớp còn `XLB001430` không khớp.
   - không mã → UNMATCHED/`NO_ORDER_CODE`; mã không khớp → UNMATCHED/`ORDER_NOT_FOUND`.
   - khớp đơn đang chờ: đủ → MATCHED, đơn PENDING_CONFIRMATION; thiếu → MATCHED/`UNDERPAID` (QR theo số còn thiếu, ghi lịch sử đơn); thừa → MATCHED/`OVERPAID` + tạo `refund` REQUIRED cho phần thừa.
   - khớp đơn đã đủ tiền → UNMATCHED/`ORDER_ALREADY_PAID` + `order_id` + `refund` REQUIRED toàn bộ khoản.
   - khớp đơn đã huỷ / hết hạn → UNMATCHED/`ORDER_CANCELLED|ORDER_EXPIRED` + `order_id` + `refund` REQUIRED toàn bộ khoản.
3. Hết hạn giữ hàng (job):
   - chưa nhận đồng nào → huỷ như hiện nay.
   - đã nhận một phần → gia hạn MỘT lần: dời `payments.due_at` thêm `holdMinutes`, ghi `payments.hold_extended_at`, ghi lịch sử đơn. Quyết định gia hạn / huỷ nằm TRONG saga huỷ (dưới khoá đơn → thanh toán, cùng thứ tự với webhook), job chỉ chọn đơn quá hạn.
   - hết lần gia hạn mà vẫn thiếu → huỷ đơn (trả hàng) + `refund` REQUIRED bằng số đã nhận; các `bank_transfers` của đơn chuyển issue `ORDER_CANCELLED` (cần hoàn).
4. Huỷ đơn đã thanh toán (khách/nhân viên) → `refund` REQUIRED bằng số đã nhận (thay cho chỉ bật `refund_required`).
5. Nhân viên hoàn tiền: chuyển tiền ở ngân hàng → trên LuxBerry bấm "Đã hoàn" nhập mã tham chiếu lệnh chuyển + ghi chú → `refund` DONE; khoản tiền liên quan: UNMATCHED → RESOLVED, MATCHED giữ MATCHED; `orders.refund_required = false` khi không còn refund REQUIRED nào; ghi lịch sử đơn; email báo khách đã hoàn (mẫu `refund-completed`).
6. Khoản UNMATCHED không rõ đơn: nhân viên "Gắn vào đơn" (nhận DH hoặc LB, có ô tìm đơn đang chờ chuyển khoản) | "Hoàn tiền" (tạo refund rồi hoàn như bước 5) | "Bỏ qua" (bắt buộc ghi lý do; chỉ cho khoản chưa ghi tiền vào đơn nào).
7. Khoản MATCHED/OVERPAID: không cho "Bỏ qua" (tiền đã vào đơn); chỉ xử lý qua refund của phần thừa, hoặc "Giữ tiền thừa" (khách đồng ý, ghi lý do) → refund CANCELLED, khoản vẫn MATCHED.
8. Khoản MATCHED/UNDERPAID khi đơn còn chờ: KHÔNG nằm trong "Cần xử lý" (đang chờ khách chuyển nốt); chỉ vào "Cần xử lý" khi đơn đã huỷ (qua refund).

## Nhãn tiếng Việt

- Khoản tiền: UNMATCHED "Chưa khớp đơn" · MATCHED "Đã ghi nhận" · RESOLVED "Đã xử lý" · IGNORED "Đã bỏ qua".
- Lý do: NO_ORDER_CODE "Không có mã thanh toán" · ORDER_NOT_FOUND "Mã không khớp đơn nào" · UNDERPAID "Chuyển thiếu {đã nhận}/{phải trả}" · OVERPAID "Chuyển thừa {x}" · ORDER_ALREADY_PAID "Chuyển trùng, đơn đã đủ tiền" · ORDER_EXPIRED "Về sau khi hết hạn giữ hàng" · ORDER_CANCELLED "Về sau khi đơn đã huỷ" · OTHER_ACCOUNT "Sai tài khoản nhận" · OUTGOING "Tiền ra" · ZERO_AMOUNT "Số tiền 0".
- Hoàn tiền: REQUIRED "Cần hoàn" · DONE "Đã hoàn" · CANCELLED "Không hoàn (giữ lại)".
- Thanh toán của đơn: "Chờ chuyển khoản" · "Đã nhận một phần" · "Đã thanh toán" · "Hết hạn thanh toán" · "Cần hoàn tiền" · "Đã hoàn tiền".

---

## Thứ tự

Chỉ bắt đầu sau khi đợt "cài đặt + email chung + chatbot" đã kiểm thử tích hợp và push. Người điều phối commit hợp đồng trước (DTO, TCP message, topic `refund-completed`, mã lỗi). S1 chia ba phần chạy lần lượt, mỗi lúc một agent: S1a dữ liệu + khớp tiền + hết hạn + saga; S1b API đối soát + refund + chi tiết đơn; S1c mail + PDF. S2 sau khi DTO đã commit.

## Task S1: Backend — refunds, khớp tiền, hết hạn, đối soát (order + bff + libs)

**Files:** `apps/order/src/app/modules/payment/**` (entity `refund.entity.ts`, `refund-code` theo mẫu `order-code.service.ts`, `transfer-matching.util.ts` + spec, `payment.service.ts`, `payment-expiry.service.ts`, `bank-transfer.repository.ts`, mapper), `order/sagas/order-cancel.saga.ts`, `order/utils/order-state.util.ts`, `order` mappers (chi tiết đơn), `libs/interfaces/src/lib/gateway/payment/**`, `libs/interfaces/src/lib/tcp/**` (payment), `libs/constants` (TCP message, error code), `apps/bff` controller thanh toán/đối soát/đơn.

- [ ] `refunds(id, code HT…, order_id, bank_transfer_id null, amount, reason OVERPAID|LATE_PAYMENT|DUPLICATE|ORDER_CANCELLED|UNKNOWN_TRANSFER, status REQUIRED|DONE|CANCELLED, bank_reference, note, created_by, refunded_by, refunded_at, created_at, updated_at)`; `bank_transfers.order_id` (null); `payments.hold_extended_at` (null).
- [ ] Khớp tiền theo "Luồng nghiệp vụ" bước 2 (bỏ lookbehind trước `LB`/`DH`, chỉ giữ ranh giới sau `(?!\d)`; `transferType` mặc định `in` khi thiếu).
- [ ] Hết hạn theo bước 3; huỷ đơn đã nhận tiền theo bước 4 (saga huỷ tạo refund + cập nhật `bank_transfers`). Job dùng `orderCode` thật, không dùng mã LB làm mã đơn.
- [ ] Hành động đối soát theo bước 6–7: `MATCH {orderCode: DH|LB}`, `REFUND`, `IGNORE {reason bắt buộc}`, `KEEP_EXCESS {reason}`; hoàn tất refund `{bankReference, note}`. Mỗi hành động ghi `order_status_history` (nếu có đơn) với `changed_by` và lý do.
- [ ] `GET admin/payments/transfers?view=action|unmatched|refund|matched|resolved|ignored|all&issue&q&from&to&page&limit` (q: nội dung, mã tham chiếu, id SePay, mã DH/LB) + `GET …/summary` (đếm theo view); mỗi dòng kèm `order {code, status, customerName}` nếu có, `refund {code, status, amount}` nếu có, `resolvedBy/At`.
- [ ] `GET admin/payments/refunds?status` + `POST admin/payments/refunds/:code/complete`.
- [ ] `POST payments/orders/:code/cancel` (chỉ chủ đơn, đơn SePay chưa nhận đồng nào): "Huỷ thanh toán" = huỷ đơn, trả hàng (dùng saga huỷ có sẵn).
- [ ] Chi tiết đơn (khách + nhân viên) trả `payment {method, status, transferContent, amount, paidAmount, remaining, dueAt, holdExtendedAt, transfers[{sepayId, referenceCode, amount, transactionDate, status, issue}], refunds[{code, amount, reason, status, bankReference, refundedAt}]}` (khách: không có sepayId, note nội bộ).
- [ ] Email: `order-paid` in mã thanh toán + mã tham chiếu; mẫu mới `refund-completed` (sự kiện Kafka `refund-completed` khai trong `libs/constants`, payload trong `events.interface.ts`). Hoá đơn PDF in mã thanh toán + mã tham chiếu.
- [ ] Unit test: khớp tiền (mọi nhánh bước 2, chuỗi dán liền chữ số), hết hạn (gia hạn 1 lần, huỷ + refund), hành động đối soát (UNDERPAID không còn kẹt, OVERPAID không bỏ qua được), refund code, huỷ thanh toán.

## Task S2: Frontend — đối soát, hoàn tiền, khối thanh toán (frontend_v2)

**Files:** `src/app/admin/payments/page.tsx` (tách component), `src/services` + `src/types` thanh toán, trang chi tiết đơn nhân viên (`staff/orders/[id]`), chi tiết đơn khách, `checkout/payment/page.tsx`, nhãn trong một file `src/lib/paymentLabels.ts`.

- [ ] Trang Đối soát: tab theo `view` có số đếm (summary), lọc lý do, khoảng ngày, ô tìm; cột: thời gian, số tiền, nội dung, mã tham chiếu (nút chép), id SePay, đơn liên quan (mã + nhãn trạng thái + tên khách, link), lý do có số, người xử lý; thao tác theo lý do (Gắn vào đơn có ô tìm đơn đang chờ / Hoàn tiền / Bỏ qua bắt buộc lý do / Giữ tiền thừa / Mở đơn).
- [ ] Tab/khối "Cần hoàn": danh sách refund REQUIRED, hộp "Đã hoàn" nhập mã tham chiếu lệnh chuyển + ghi chú.
- [ ] Chi tiết đơn nhân viên: khối Thanh toán (mã thanh toán, đã nhận / còn thiếu, hạn giữ hàng, đã gia hạn, danh sách khoản tiền, danh sách hoàn tiền + nút "Đã hoàn").
- [ ] Chi tiết đơn khách: mã thanh toán, đã nhận / còn thiếu, mã tham chiếu, trạng thái hoàn tiền (mã HT, số tiền, đã hoàn lúc, mã tham chiếu lệnh hoàn).
- [ ] Trang QR (theo cách các trang TMĐT lớn làm: xác nhận tự động, KHÔNG có nút "Tôi đã chuyển khoản"): mã đơn, số tiền, mã thanh toán (nút chép), QR, đồng hồ đếm ngược tới `dueAt`, dòng "Đang chờ thanh toán — trang tự cập nhật khi tiền về" (poll như hiện nay), nút "Huỷ thanh toán" (xác nhận rồi gọi cancel), dòng "Đã chuyển mà sau 5 phút chưa cập nhật: gọi hotline kèm mã đơn" (hotline lấy từ Cài đặt); chuyển thiếu thì hiện đã nhận / còn thiếu và QR theo số còn thiếu.
- [ ] Cập nhật PAGE_MAP / COMPONENT_MAP / CHANGE_LOG.

## Task S3: Kiểm thử tích hợp

- [ ] Webhook giả (đúng chữ ký) cho từng nhánh bước 2 → bảng đối soát hiện đúng tab/nhãn.
- [ ] Chuyển thiếu → hết hạn → gia hạn → hết hạn lần hai → đơn huỷ, refund REQUIRED → "Đã hoàn" → email `refund-completed` trong Mailpit, đơn hết cảnh báo.
