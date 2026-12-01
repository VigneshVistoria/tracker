import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

// One work-item import run (migrations/2026-12-requirements-import.sql).
@Entity('srs_imports')
export class SrsImport {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column()
  projectId: number;

  @Column({ type: 'varchar', length: 255 })
  fileName: string;

  // SHA-256 of the uploaded file.
  @Column({ type: 'varchar', length: 64 })
  fileHash: string;

  // Module / Phase the new Tracker tasks were created in.
  @Column({ type: 'int', nullable: true })
  moduleId: number | null;

  @Column({ type: 'int', nullable: true })
  phaseId: number | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  counts: Record<string, any>;

  @Column({ type: 'int', default: 0 })
  warningCount: number;

  @Column()
  importedByUserId: number;

  @Column({ type: 'timestamp', default: () => 'now()' })
  importedAt: Date;
}
