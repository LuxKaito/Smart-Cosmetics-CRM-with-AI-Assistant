# saga-orchestration

Bộ điều phối saga (orchestration) dùng chung. Import bằng `@common/saga-orchestration/*`.

- `saga.types.ts`: `SagaDefinition`, `SagaStep` (`execute` + `compensate`), `SagaStore`, các enum trạng thái.
- `saga-orchestrator.ts`: `SagaOrchestrator.execute()` chạy một saga mới; `recover()` xử lý tiếp saga dang dở.
- `saga-orchestration.module.ts`: `SagaOrchestrationModule.forRoot({ store, imports })`.
- `in-memory-saga.store.ts`: nơi lưu trong bộ nhớ, dùng cho test.

Thư viện không biết saga được lưu ở đâu. Dịch vụ cài đặt `SagaStore`; dịch vụ order lưu bảng `saga_instances`
bằng TypeORM (`apps/order/src/app/modules/saga`).

## Quy ước của một bước

- `execute` ném lỗi nghĩa là bước thất bại. Giá trị trả về được gộp vào context.
- `compensate` phải gọi lặp được và phải an toàn cả khi `execute` chưa chạy xong, vì bước vừa lỗi cũng được hoàn tác
  (một lời gọi sang dịch vụ khác hết thời hạn chờ có thể đã được thực hiện).
- Bước là transaction cục bộ gọi `handle.commit(manager, patch)` để tiến độ saga commit cùng dữ liệu nghiệp vụ.
- `recovery: 'compensate'`: bước lỗi hoặc saga bị bỏ dở thì hoàn tác. `recovery: 'retry'`: chạy lại cho tới khi xong.
- Hoàn tác lỗi không bị bỏ qua: saga ở lại `COMPENSATING` và `recover()` thử lại.

## Test

`npx nx test saga-orchestration`
