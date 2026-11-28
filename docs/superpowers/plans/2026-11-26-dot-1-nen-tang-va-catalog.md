# Đợt 1 – Nền tảng và dịch vụ catalog: kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sửa các lỗi ở mục 11 của tài liệu thiết kế, dựng PostgreSQL + TypeORM theo từng dịch vụ, và có dịch vụ `catalog` trả danh sách, chi tiết sản phẩm và cây danh mục qua BFF với dữ liệu thật.

**Architecture:** BFF (HTTP) gọi `catalog` qua TCP theo mẫu của khóa học. `catalog` là ứng dụng hybrid NestJS, lưu ở database riêng `catalog_db` bằng TypeORM. Entity nằm trong app; BFF chỉ dùng DTO ở `libs/interfaces`.

**Tech Stack:** NestJS 11, Nx 23, TypeScript 6, TypeORM + pg, PostgreSQL 18 (Docker), Jest.

**Spec:** `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.html` (mục 2, 4, 5, 7.4, 10, 11).

## Global Constraints

- Không dùng MongoDB. Mỗi dịch vụ một database và một tài khoản riêng; biến môi trường có tiền tố theo dịch vụ (`CATALOG_DB_*`, `ORDER_DB_*`, `USER_ACCESS_DB_*`).
- Entity nằm trong `apps/<dịch vụ>/src/app/modules/<miền>/entities`; không tạo `libs/entities`, `libs/schemas`.
- Kiểu trả về TCP là DTO trong `libs/interfaces`, không phải entity.
- Phản hồi REST: `{ success, message, data }`; lỗi: `{ success: false, message, data: { code, details } }`.
- `_id` của sản phẩm trả cho frontend là mã `SP000001`.
- Tên bảng số nhiều, cột `snake_case`; `synchronize` chỉ bật khi `NODE_ENV=development`.
- Không commit; người dùng tự commit.
- Cổng: bff 3300, order 3301/TCP 3401, catalog 3302/TCP 3402. PostgreSQL của dự án ra máy ở cổng 5434 (5432 và 5433 trên máy đã có tiến trình khác dùng).

## Phạm vi

Trong đợt này: mục 11 của spec (trừ việc commit), hạ tầng PostgreSQL, `TypeOrmConfiguration` theo tiền tố, dịch vụ `catalog` phần đọc (danh mục, thương hiệu, loại da, sản phẩm, ảnh, biến thể), ba API công khai ở BFF, công cụ nạp dữ liệu sản phẩm.

Để đợt sau: API quản trị sản phẩm (cần guard của đợt xác thực), đánh giá, giữ tồn kho, nội dung, migration TypeORM, dịch vụ `order` phần nghiệp vụ.

## Tasks

### Task 1: Dọn nền (mục 11 của spec)

**Files:** `package.json`, `nx.json`, `eslint.config.mjs`, `.gitattributes`, `.env`, `.env.example`, `docker-compose.provider.yaml`, `libs/configuration/src/lib/{base,app,tcp}.config.ts`, `apps/cosmetics → apps/order`, `apps/bff/src/{main.ts,app/*,configuration/index.ts}`, mọi `project.json` (tags).

- [ ] Gỡ MongoDB: bỏ `MongoProvider`, `MONGO_CONFIG`, xóa `mongo.config.ts`, bỏ biến `MONGODB_*`.
- [ ] `npm i uuid @nestjs/typeorm typeorm pg` và `npm i -D exceljs`.
- [ ] Đổi tên file compose (bỏ ký tự U+200E); đổi `cosmetics` → `order` (thư mục, project, biến môi trường, `TCP_SERVICES.ORDER_SERVICE`).
- [ ] Sửa chính tả `BaseConfiguration`, `AppConfiguration`; cổng HTTP của dịch vụ đọc từ cấu hình.
- [ ] `nx.json` `defaultBase: main`; tag `type:app` / `type:lib` + ràng buộc; CORS theo danh sách nguồn, `credentials: true`.
- [ ] Verify: `npx nx run-many -t lint,test,build` qua hết.

### Task 2: PostgreSQL và TypeORM theo dịch vụ

**Files:** `docker-compose.provider.yaml`, `docker/postgres/init/01-databases.sh`, `libs/configuration/src/lib/type-orm.config.ts`, `libs/utils/src/lib/{snake-naming.strategy,base.entity,string.util}.ts` (+ spec).

**Interfaces – Produces:** `new TypeOrmConfiguration(prefix: string)`, `TypeOrmProvider` (đọc `TYPEORM_CONFIG.*`), `SnakeNamingStrategy`, `BaseEntity { id: string; createdAt; updatedAt }`, `slugify(text): string`.

- [ ] Viết spec cho `slugify` và `SnakeNamingStrategy`, chạy thấy đỏ, cài đặt, chạy thấy xanh.
- [ ] Compose + script tạo 4 database, 4 tài khoản, extension `unaccent`, `pg_trgm` cho `catalog_db`.
- [ ] Verify: `docker compose -f docker-compose.provider.yaml up -d`, đăng nhập được bằng tài khoản `catalog` vào `catalog_db` và bị từ chối ở `order_db`.

### Task 3: Dịch vụ catalog (đọc)

**Files:** `apps/catalog/**` (main, configuration, app.module, `modules/product/{entities,repositories,services,controllers,mappers}`), `libs/constants/src/lib/enum/{tcp-request-message,error-code}.enum.ts`, `libs/interfaces/src/lib/{gateway,tcp}/product/*`, `libs/utils/src/lib/rpc.util.ts`.

**Interfaces – Produces:** thông điệp `catalog.product.get_list`, `catalog.product.get_one`, `catalog.category.get_summary`; DTO `ProductListQueryDto`, `ProductResponseDto`, `ProductListResponseDto`, `CategorySummaryResponseDto`.

- [ ] Spec trước cho phần logic thuần: phân tích truy vấn (sort `price` → giá bán, kẹp `limit`), mapper entity → DTO (`_id` = mã SP, phần trăm giảm, các cấp danh mục), tóm tắt danh mục.
- [ ] Entity, repository, service, controller TCP.
- [ ] Verify: unit test xanh; app khởi động và tạo bảng trong `catalog_db`.

### Task 4: BFF – API sản phẩm và khuôn phản hồi

**Files:** `libs/interfaces/src/lib/gateway/response.interface.ts`, `libs/interceptors/src/lib/exception.interceptor.ts` (+ spec), `apps/bff/src/app/modules/product/*`.

- [ ] Spec cho interceptor: thành công có `success: true`; lỗi RPC có mã → `{ success: false, message, data: { code } }` với đúng HTTP status.
- [ ] `GET /products`, `GET /products/categories`, `GET /products/:id`.
- [ ] Verify: gọi thật qua `curl` khi hai app và PostgreSQL đang chạy.

### Task 5: Nạp dữ liệu sản phẩm

**Files:** `tools/seed/catalog-products.js`, target `seed` trong `apps/catalog/project.json`.

- [ ] Đọc `Chatbot_V4/data/seed/products.xlsx` và `variants.json`; cấp mã SP theo đúng quy tắc của chatbot (chuẩn hóa tên NFC, bỏ trùng theo tên, đánh số theo thứ tự).
- [ ] Verify: số sản phẩm bằng 2.288; đối chiếu mã SP của vài sản phẩm với bảng `products` của chatbot.

## Self-review

- Mục 11 của spec: #1–#10 nằm ở Task 1; #11 (commit) để người dùng làm.
- Spec 7.4: đợt này tạo 6 trong 11 bảng của catalog; 5 bảng còn lại ghi rõ ở "Để đợt sau".
- Spec 4.5: khuôn phản hồi và `_id` sản phẩm nằm ở Task 3–4.
