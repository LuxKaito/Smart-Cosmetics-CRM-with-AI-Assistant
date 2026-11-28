import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Một quyền dạng <đối tượng>.<hành động>, ví dụ order.confirm. Danh sách ở PERMISSION (libs/constants). */
@Entity({ name: 'permissions' })
export class Permission {
  @PrimaryGeneratedColumn('identity', { type: 'smallint' })
  id: number;

  @Column({ type: 'varchar', length: 64, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string | null;
}
