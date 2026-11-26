import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

@Entity('projects')
export class Project {
  @PrimaryGeneratedColumn()
  id: number;

  // Multi-tenant conversion Phase A - unused until Phase C wires up query
  // filtering. Nullable only until the migration's backfill runs, which
  // also adds the NOT NULL + FK.
  @Column({ nullable: true })
  tenantId: number;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  // PM review gate (2026-10-13): when on, a developer's task submission
  // waits for a PM before QA (backend/src/tasks/pm-review.ts). Admin
  // switches it per project; default off.
  @Column({ default: false })
  pmReviewEnabled: boolean;

  // CC-016 (26-11-2026) switch qa_auto_verdict: QA quick Pass / Fail on
  // tasks waiting in QA + a reminder after 2 working days. NULL = off; a
  // time = on since then (reminders only for rounds submitted after it).
  @Column({ type: 'timestamptz', nullable: true })
  qaAutoVerdictSince: Date | null;

  // Defect classification + triage (2026-10-27): when on, QA classifies
  // new defects and the developer must Accept or Dispute each one
  // (backend/src/tasks/defect-triage.ts). Admin or Program Manager
  // switches it per project; default off.
  @Column({ default: false })
  defectTriageEnabled: boolean;

  // Developer submission checklist (defect triage Stage 2, 2026-10-27):
  // when on, Submit for QA needs the checklist complete
  // (backend/src/tasks/submission-checklist.ts). Admin or Program Manager
  // switches it per project; default off.
  @Column({ default: false })
  submissionChecklistEnabled: boolean;

  // Performance Tracking (2026-10-28, backend/src/performance-tracking/):
  // the per-project switch (Admin or Program Manager; default off) and
  // when it was FIRST switched on - the project's go-live date, never reset.
  @Column({ default: false })
  performanceTrackingEnabled: boolean;

  @Column({ type: 'timestamp', nullable: true })
  performanceTrackingSince: Date | null;

  // Dependency tasks (2026-11-05, migrations/2026-11-dependency-tasks.sql):
  // when on, a dependency ticket with an internal owner also gets a linked
  // task (backend/src/task-dependency-tickets/dependency-tasks.ts). Admin or
  // Program Manager switches it per project; default off.
  @Column({ default: false })
  dependencyTasksEnabled: boolean;

  // Hand over to development (2026-11-12, migrations/2026-11-design-handover.sql,
  // ../task-handovers/design-handovers.ts): Admin or Program Manager switches
  // it per project; default off. Handovers already started keep working.
  @Column({ default: false })
  designHandoverEnabled: boolean;

  // Dependency attachments (2026-11-13, migrations/2026-11-dependency-
  // attachments.sql): files on dependency tickets (raise + resolve) and the
  // resolution note. Admin or Program Manager; default off. Separate from
  // dependencyTasksEnabled - also covers simple and external-owner tickets.
  @Column({ default: false })
  dependencyAttachmentsEnabled: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
