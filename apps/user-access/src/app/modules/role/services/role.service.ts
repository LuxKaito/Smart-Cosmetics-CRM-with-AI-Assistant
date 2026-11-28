import { HttpStatus, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { PERMISSION, ROLE, ROLE_PERMISSIONS } from '@common/constants/enum/role.enum';
import { rpcError } from '@common/utils/rpc.util';
import { runInTransaction } from '../../../common/transaction.util';
import { Role } from '../entities/role.entity';

const ROLE_DESCRIPTIONS: Record<ROLE, string> = {
  [ROLE.ADMIN]: 'Quản trị viên',
  [ROLE.STAFF]: 'Nhân viên',
  [ROLE.CUSTOMER]: 'Khách hàng',
};

/** Sequence sinh mã khách hàng (mục 7.3 của thiết kế). TypeORM không tự tạo sequence rời nên dịch vụ tạo khi khởi động. */
export const CUSTOMER_CODE_SEQUENCE = 'customer_code_seq';

@Injectable()
export class RoleService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RoleService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Bảo đảm dữ liệu nền có sẵn trước khi nhận yêu cầu: sequence mã khách hàng và ba vai trò cùng tập quyền mặc định.
   * Thiếu vai trò CUSTOMER thì không đăng ký được tài khoản nào, nên không thể chờ tới lúc chạy script nạp dữ liệu.
   */
  async onApplicationBootstrap() {
    await this.dataSource.query(`CREATE SEQUENCE IF NOT EXISTS ${CUSTOMER_CODE_SEQUENCE} AS bigint START WITH 1`);
    try {
      await this.syncDefaults();
    } catch (error) {
      // Thường gặp khi chạy lần đầu với NODE_ENV=production: TypeORM không tự tạo bảng (xem TypeOrmConfiguration.SYNCHRONIZE).
      this.logger.error(
        'Không ghi được vai trò và quyền mặc định. Nếu database chưa có bảng, hãy chạy một lần với USER_ACCESS_DB_SYNCHRONIZE=true ' +
          'hoặc tạo bảng bằng migration. Lỗi gốc: ' +
          (error as Error).message,
      );
      throw error;
    }
  }

  /** Ghi `PERMISSION` và `ROLE_PERMISSIONS` (libs/constants) vào database. Chạy lại nhiều lần cho cùng một kết quả. */
  async syncDefaults(): Promise<void> {
    await runInTransaction(this.dataSource, async (manager) => {
      await manager.query(`INSERT INTO permissions (code) SELECT unnest($1::varchar[]) ON CONFLICT (code) DO NOTHING`, [
        Object.values(PERMISSION),
      ]);
      for (const role of Object.values(ROLE)) {
        await manager.query(
          `INSERT INTO roles (name, description) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description`,
          [role, ROLE_DESCRIPTIONS[role]],
        );
        await manager.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = ANY($2::varchar[])
           WHERE r.name = $1
           ON CONFLICT DO NOTHING`,
          [role, ROLE_PERMISSIONS[role]],
        );
        // Quyền bị rút khỏi vai trò trong mã nguồn thì cũng bị rút trong database.
        await manager.query(
          `DELETE FROM role_permissions rp USING roles r, permissions p
           WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = $1 AND NOT (p.code = ANY($2::varchar[]))`,
          [role, ROLE_PERMISSIONS[role]],
        );
      }
    });
    this.logger.log('Đã đồng bộ vai trò và quyền mặc định.');
  }

  async getByName(name: ROLE, manager: EntityManager = this.dataSource.manager): Promise<Role> {
    const role = await manager.findOne(Role, { where: { name } });
    if (!role) {
      this.logger.error(`Thiếu vai trò ${name} trong bảng roles.`);
      throw rpcError(ERROR_CODE.INTERNAL_ERROR, HttpStatus.INTERNAL_SERVER_ERROR);
    }
    return role;
  }
}
