import { CreateDateColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Phần chung của mọi entity: khoá chính `bigint` tự tăng và hai mốc thời gian.
 * `bigint` của PostgreSQL vượt quá số nguyên an toàn của JavaScript nên TypeORM trả về chuỗi.
 */
export abstract class BaseEntity {
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  id: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
