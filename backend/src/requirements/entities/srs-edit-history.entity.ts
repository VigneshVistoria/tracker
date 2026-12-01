import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

export type SrsHistoryEntity = 'srs' | 'section' | 'block' | 'requirement' | 'comment';
export type SrsHistoryAction = 'seeded' | 'created' | 'updated' | 'moved' | 'deleted' | 'submitted' | 'signed_off' | 'unlocked' | 'resolved' | 'reopened';

// SRS editor history. Append-only: a database trigger refuses UPDATE and
// DELETE (migrations/2026-11-requirements-s3.sql). Autosave writes at most
// one row per block, person and 10 minutes.
@Entity('srs_edit_history')
export class SrsEditHistory {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column({ type: 'varchar', length: 20 })
  entityType: SrsHistoryEntity;

  @Column({ type: 'int', nullable: true })
  entityId: number | null;

  @Column({ type: 'varchar', length: 20 })
  action: SrsHistoryAction;

  @Column({ type: 'jsonb', nullable: true })
  before: unknown;

  @Column({ type: 'jsonb', nullable: true })
  after: unknown;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'int', nullable: true })
  userId: number | null;

  @Column({ type: 'timestamp', default: () => 'now()' })
  createdAt: Date;
}
