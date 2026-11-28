import { Column, Entity } from 'typeorm';
import { BaseEntity } from '@common/utils/base.entity';

@Entity({ name: 'brands' })
export class Brand extends BaseEntity {
  @Column({ type: 'varchar', length: 160, unique: true })
  name: string;

  @Column({ type: 'varchar', length: 200, unique: true })
  slug: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  originCountry: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  logoUrl: string | null;
}
