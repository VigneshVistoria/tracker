import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

export type SrsBlockKind = 'text' | 'requirement';

// One block of a section's body, in order: cleaned HTML (kind 'text') or a
// requirement (kind 'requirement', one srs_requirements row; a requirement
// is in at most one live block). Soft-deleted only.
@Entity('srs_blocks')
export class SrsBlock {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column()
  sectionId: number;

  @Column({ type: 'varchar', length: 12 })
  kind: SrsBlockKind;

  @Column({ type: 'text', nullable: true })
  html: string | null;

  @Column({ type: 'int', nullable: true })
  requirementId: number | null;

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
