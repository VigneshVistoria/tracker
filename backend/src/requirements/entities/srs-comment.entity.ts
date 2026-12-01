import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

// A review comment on the SRS (sectionId and requirementId null), a section
// or a requirement. Replies point at their thread via parentId; only a
// thread is resolved. Soft-deleted only.
@Entity('srs_comments')
export class SrsComment {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column({ type: 'int', nullable: true })
  sectionId: number | null;

  @Column({ type: 'int', nullable: true })
  requirementId: number | null;

  @Column({ type: 'int', nullable: true })
  parentId: number | null;

  @Column({ type: 'text' })
  body: string;

  @Column()
  authorUserId: number;

  @Column({ type: 'timestamp', nullable: true })
  resolvedAt: Date | null;

  @Column({ type: 'int', nullable: true })
  resolvedByUserId: number | null;

  @Column({ type: 'timestamp', default: () => 'now()' })
  createdAt: Date;

  @Column({ type: 'timestamp', default: () => 'now()' })
  updatedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  deletedAt: Date | null;

  @Column({ type: 'int', nullable: true })
  deletedByUserId: number | null;
}
