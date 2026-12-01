import { Entity, Column, PrimaryGeneratedColumn } from 'typeorm';

export type ImportKeyKind = 'epic' | 'story' | 'task' | 'decision';

// The import file's ID column (external key) -> the row it became, per SRS:
// epic -> srs_epics, story -> srs_stories, task -> project_tasks,
// decision -> srs_client_items. A re-upload with the same ID updates that
// row (tasks: never changed, only linked) instead of creating a duplicate.
@Entity('srs_import_keys')
export class SrsImportKey {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  tenantId: number;

  @Column()
  srsId: number;

  @Column({ type: 'varchar', length: 10 })
  kind: ImportKeyKind;

  @Column({ type: 'varchar', length: 100 })
  externalId: string;

  @Column()
  entityId: number;

  @Column()
  firstImportId: number;

  @Column()
  lastImportId: number;
}
