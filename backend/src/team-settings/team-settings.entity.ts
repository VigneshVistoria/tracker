import { Entity, Column, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// One row per tenant (migrations/2026-10-daily-scrum-settings.sql) - the
// team's time zone for Daily Scrum's "today" and "since last working day"
// window, plus working hours that are shown for information only and never
// cut that window (confirmed with the user 2026-10-12). Edited by Admin and
// Program Manager from Admin -> Daily Scrum Settings. A tenant with no row
// uses TEAM_SETTINGS_DEFAULTS (time-zone.ts) - nothing is written
// until someone saves.
@Entity('team_settings')
export class TeamSettings {
  @PrimaryColumn()
  tenantId: number;

  // IANA zone name, e.g. 'Africa/Addis_Ababa' - checked with
  // isValidTimeZone() before it's saved.
  @Column({ default: 'Africa/Addis_Ababa' })
  timeZone: string;

  // 'HH:MM', display only.
  @Column({ type: 'varchar', length: 5, default: '07:30' })
  workdayStart: string;

  @Column({ type: 'varchar', length: 5, default: '15:30' })
  workdayEnd: string;

  // PM review gate reminders (2026-10-13): a ticket waiting for the PM
  // longer than this many working days reminds the PMs, and at twice that
  // the Admins too when pmReminderToAdmin is on.
  @Column({ type: 'int', default: 2 })
  pmReminderWorkingDays: number;

  @Column({ default: true })
  pmReminderToAdmin: boolean;

  // QA Reject as "Not ready for testing" (2026-10-27): the reasons QA picks
  // from, edited by Admin and Program Manager from Admin -> QA Review
  // Settings. No row, or an empty list (never saved), means
  // DEFAULT_QA_NOT_READY_REASONS (tasks/qa-not-ready.ts); saving needs at
  // least one reason.
  // Entries are labels, except the dependency reason, stored as
  // { label, code } (Performance Tracking S4 - tasks/qa-intake.ts).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  qaNotReadyReasons: Array<string | { label: string; code: string }>;

  // Performance Tracking S4 (2026-10-28): the Test failed reasons QA picks
  // from on a tracked project. '[]' = DEFAULT_QA_TEST_FAILED_REASONS
  // (tasks/qa-intake.ts).
  @Column({ type: 'jsonb', default: () => "'[]'" })
  qaTestFailedReasons: string[];

  // Defect classification + triage (2026-10-27): the editable lists and
  // rules (severities, types, origins, environments, dispute reasons,
  // required fields, triage working days), edited by Admin and Program
  // Manager from Admin -> Defect Triage Settings. '{}' (never saved) or any
  // missing key means DEFAULT_DEFECT_TRIAGE_SETTINGS
  // (tasks/defect-triage.ts, resolveDefectTriageSettings()).
  @Column({ type: 'jsonb', default: () => "'{}'" })
  defectTriageSettings: Record<string, unknown>;

  // Developer submission checklist (2026-10-27): root causes, which items
  // are required per kind, which artifact types count as link / evidence,
  // minimum text length. '{}' or a missing key means the defaults
  // (tasks/submission-checklist.ts, resolveSubmissionChecklistSettings()).
  @Column({ type: 'jsonb', default: () => "'{}'" })
  submissionChecklistSettings: Record<string, unknown>;

  // "New My work screen" (2026-11-17, migrations/2026-11-my-work-screen.sql):
  // Admin/PM switch for the developer home "My work" screen, OFF by
  // default, plus optional pilot users who get it while it is off.
  // See my-work-screen/my-work-screen.ts.
  @Column({ type: 'jsonb', default: () => `'{"enabled": false, "pilotUserIds": []}'` })
  myWorkScreen: { enabled?: boolean; pilotUserIds?: number[] };

  // Requirements traceability switch "requirements_tree" (2026-11-25,
  // migrations/2026-11-requirements-s1.sql): Admin/PM, OFF by default.
  // See requirements/requirements.ts.
  @Column({ default: false })
  requirementsTree: boolean;

  // Requirements work-item import from Excel (2026-12-01,
  // migrations/2026-12-requirements-import.sql): Admin/PM switch, OFF by
  // default; only a Program Manager can import. See requirements/srs-import.ts.
  @Column({ default: false })
  requirementsImport: boolean;

  // [CC-022] dev_story_view (migrations/2026-12-dev-story-view.sql): the
  // projects where developers see the stories behind their own tasks.
  // Empty = OFF. See requirements/story-view.ts.
  @Column({ type: 'jsonb', default: () => "'[]'" })
  devStoryViewProjectIds: number[];

  // [CC-023] dev_next_step (migrations/2026-12-dev-next-step.sql): the
  // projects where the assignee sees "Your next step" on the task page.
  // Empty = OFF. See dev-next-step/dev-next-step.ts.
  @Column({ type: 'jsonb', default: () => "'[]'" })
  devNextStepProjectIds: number[];

  @UpdateDateColumn()
  updatedAt: Date;

  @Column({ type: 'int', nullable: true })
  updatedByUserId: number | null;
}
