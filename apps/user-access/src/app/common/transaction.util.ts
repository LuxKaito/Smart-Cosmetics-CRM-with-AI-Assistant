import { DataSource, EntityManager } from 'typeorm';

/**
 * Chạy `work` trong một transaction bằng QueryRunner (cách tài liệu NestJS khuyến nghị cho việc ghi nhiều bảng):
 * xong thì commit, có lỗi thì rollback rồi ném lại lỗi, và luôn trả kết nối về pool.
 */
export const runInTransaction = async <T>(
  dataSource: DataSource,
  work: (manager: EntityManager) => Promise<T>,
): Promise<T> => {
  const queryRunner = dataSource.createQueryRunner();
  await queryRunner.connect();
  await queryRunner.startTransaction();
  try {
    const result = await work(queryRunner.manager);
    await queryRunner.commitTransaction();
    return result;
  } catch (error) {
    await queryRunner.rollbackTransaction();
    throw error;
  } finally {
    await queryRunner.release();
  }
};

/** Mã lỗi "vi phạm ràng buộc duy nhất" của PostgreSQL. */
export const isUniqueViolation = (error: unknown): boolean => (error as { code?: string } | null)?.code === '23505';
