import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

// A section of the SRS (Stage 3 editor, migrations/2026-11-requirements-s3.sql).
// number is the label as written in the SRS ("4.1", "3, 9"); prefix is the
// requirement ID prefix used for new "/" requirements in this section. One
// level of subsections via parentId. Soft-deleted only.
@Entity('srs_sections')
export class SrsSection {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column({ type: 'int', nullable: true })
  parentId: number | null;

  @Column({ type: 'varchar', length: 20 })
  number: string;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'varchar', length: 10, nullable: true })
  prefix: string | null;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  // Bumped on every save; an older version is refused (409).
  @Column({ type: 'int', default: 1 })
  version: number;

  @Column({ type: 'int', nullable: true })
  createdByUserId: number | null;

  @Column({ type: 'int', nullable: true })
  updatedByUserId: number | null;

  @Column({ type: 'timestamp', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'now()' })
  updatedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  deletedAt: Date | null;

  @Column({ type: 'int', nullable: true })
  deletedByUserId: number | null;
}
