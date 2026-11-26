import { Entity, Column, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// CC-009 Part B (26-11-2026): per-metric score bands 0-5, one row per
// tenant and metric (migrations/2026-11-metric-pages.sql seeds them from
// the shared percent/breach lists, so no score changed). bands = the
// thresholds for scores 5, 4, 3, 2, 1; the last may be null ("anything
// else scores 1"). Edited by PM/Admin on the metric page, audited. A
// metric with no row falls back to the shared lists.
@Entity('performance_metric_bands')
export class PerformanceMetricBand {
  @PrimaryColumn()
  tenantId: number;

  @PrimaryColumn({ type: 'varchar', length: 4 })
  metric: string;

  @Column({ type: 'jsonb' })
  bands: Array<number | null>;

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ type: 'int', nullable: true })
  updatedByUserId: number | null;
}
