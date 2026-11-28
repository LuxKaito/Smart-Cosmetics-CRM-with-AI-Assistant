import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Bảng tra cứu nhỏ (vài dòng), nên khoá chính là smallint và không cần mốc thời gian. */
@Entity({ name: 'skin_types' })
export class SkinType {
  @PrimaryGeneratedColumn('identity', { type: 'smallint' })
  id: number;

  @Column({ type: 'varchar', length: 120, unique: true })
  name: string;
}
