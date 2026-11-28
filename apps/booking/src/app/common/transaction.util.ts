import { DataSource, EntityManager } from 'typeorm';

/**
 * Chạy `work` trong một transaction cục bộ của booking_db bằng QueryRunner (cách tài liệu NestJS khuyến nghị):
 * commit khi `work` xong, rollback khi `work` ném lỗi, luôn trả kết nối về pool.
 * Mọi câu lệnh trong `work` phải đi qua `manager` được truyền vào thì mới nằm trong transaction.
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
    // Rollback có thể lỗi khi kết nối đã mất; lỗi cần báo ra vẫn là lỗi gốc.
    await queryRunner.rollbackTransaction().catch(() => undefined);
    throw error;
  } finally {
    await queryRunner.release();
  }
};
