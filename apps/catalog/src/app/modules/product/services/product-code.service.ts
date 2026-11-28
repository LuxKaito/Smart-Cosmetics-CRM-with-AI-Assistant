import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { formatProductCode } from '../utils/product-input.util';

const SEQUENCE = 'product_code_seq';
/** Số lần thử lấy mã kế tiếp khi mã vừa sinh đã có người dùng (ví dụ script nạp dữ liệu vừa thêm sản phẩm). */
const MAX_ATTEMPTS = 5;

/**
 * Sinh mã SP000001… từ sequence của PostgreSQL (mục 4.6 của tài liệu thiết kế). Sequence không bị hoàn lại khi
 * transaction rollback, nên hai người thêm sản phẩm cùng lúc không bao giờ nhận trùng mã; đổi lại dãy mã có thể hở.
 */
@Injectable()
export class ProductCodeService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProductCodeService.name);

  constructor(private readonly dataSource: DataSource) {}

  /** Chạy sau khi TypeORM đã tạo bảng: tạo sequence nếu chưa có và đặt nó sau mã lớn nhất của dữ liệu đã nạp. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.dataSource.query(`CREATE SEQUENCE IF NOT EXISTS ${SEQUENCE} AS bigint START WITH 1`);
      await this.moveBehindLargestCode(this.dataSource.manager);
    } catch (error) {
      // Không chặn dịch vụ khởi động: phần đọc và tồn kho vẫn chạy được; chỉ việc thêm sản phẩm sẽ báo lỗi.
      this.logger.error(`Không chuẩn bị được sequence ${SEQUENCE}: ${(error as Error).message}`);
    }
  }

  /** Mã SP kế tiếp chưa có ai dùng. Gọi trong transaction tạo sản phẩm. */
  async next(manager: EntityManager): Promise<string> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const [{ value }] = await manager.query(`SELECT nextval('${SEQUENCE}') AS value`);
      const code = formatProductCode(Number(value));
      const [{ taken }] = await manager.query('SELECT EXISTS (SELECT 1 FROM products WHERE code = $1) AS taken', [
        code,
      ]);
      if (!taken) return code;

      await this.moveBehindLargestCode(manager);
    }
    throw new Error(`Không sinh được mã sản phẩm sau ${MAX_ATTEMPTS} lần thử`);
  }

  /** Chỉ đẩy sequence lên, không bao giờ kéo lùi, để mã đã cấp không bị cấp lại. */
  private async moveBehindLargestCode(manager: EntityManager): Promise<void> {
    await manager.query(
      `SELECT setval('${SEQUENCE}', largest.value, true)
         FROM (SELECT max(substring(code FROM 3)::bigint) AS value FROM products WHERE code ~ '^SP[0-9]+$') AS largest,
              ${SEQUENCE} AS current
        WHERE largest.value IS NOT NULL
          AND largest.value > CASE WHEN current.is_called THEN current.last_value ELSE 0 END`,
    );
  }
}
