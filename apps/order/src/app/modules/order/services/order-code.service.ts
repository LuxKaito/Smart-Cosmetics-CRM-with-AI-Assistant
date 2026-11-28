import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { formatOrderCode } from '../utils/order-state.util';

/** Tên sequence sinh số của mã đơn. Script nạp dữ liệu mẫu (tools/seed/orders.js) cũng dùng tên này. */
export const ORDER_CODE_SEQUENCE = 'order_code_seq';

/**
 * Mã đơn đầu tiên do hệ thống sinh. Dữ liệu mẫu dùng chung với chatbot chiếm DH000001…DH001429 (mục 4.6 của thiết kế),
 * nên sequence bắt đầu ngay sau đó, kể cả khi dữ liệu mẫu chưa được nạp.
 */
const FIRST_GENERATED_NUMBER = 1430;

@Injectable()
export class OrderCodeService implements OnModuleInit {
  private readonly logger = new Logger(OrderCodeService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** `synchronize` của TypeORM chỉ tạo bảng, không tạo sequence rời, nên tạo ở đây. Chạy lại không đổi gì. */
  async onModuleInit(): Promise<void> {
    await this.dataSource.query(
      `CREATE SEQUENCE IF NOT EXISTS ${ORDER_CODE_SEQUENCE} START WITH ${FIRST_GENERATED_NUMBER} MINVALUE 1`,
    );
    this.logger.log(`Sequence ${ORDER_CODE_SEQUENCE} sẵn sàng`);
  }

  /**
   * Mã đơn kế tiếp. Sequence không quay lui khi transaction rollback, nên mã có thể bị hổng số nhưng không bao giờ trùng.
   */
  async next(manager: EntityManager): Promise<string> {
    const rows = (await manager.query(`SELECT nextval('${ORDER_CODE_SEQUENCE}') AS value`)) as Array<{ value: string }>;
    return formatOrderCode(rows[0].value);
  }
}
