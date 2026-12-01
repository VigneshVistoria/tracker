import * as fs from 'fs';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { TEST_DB, assertTestDatabase } from './test-db-config';

const SRC = path.resolve(__dirname, '../../src');
// Applied in order, exactly as on production.
const MIGRATIONS = ['2026-10-client-portal-foundation.sql', '2026-10-client-portal-tickets.sql', '2026-10-client-portal-attachments.sql'].map((f) =>
  path.resolve(__dirname, '../../migrations', f),
);
const PORTAL_DIR = path.join(SRC, 'client-portal');
// The team_settings table (Daily Scrum, QA summary) - created from its real
// migration, like the portal tables, and checked against its entity.
const TEAM_SETTINGS_DIR = path.join(SRC, 'team-settings');
const DAILY_SCRUM_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-daily-scrum-settings.sql');
// Daily Scrum Stage 3 (scrum_external_waits) - same: real migration,
// checked against the entity.
const EXTERNAL_WAIT_ENTITY = path.join(SRC, 'daily-scrum', 'scrum-external-wait.entity.ts');
const EXTERNAL_WAITS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-daily-scrum-external-waits.sql');
// Defect screenshots (task_attachments) - same: real migration, checked
// against the entity.
const TASK_ATTACHMENT_ENTITY = path.join(SRC, 'tasks', 'task-attachment.entity.ts');
const TASK_ATTACHMENTS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-task-attachments.sql');
// Project Timeline (project_timeline_rows/_teams) - same: real migration,
// checked against the entities.
const TIMELINE_DIR = path.join(SRC, 'project-timeline');
const TIMELINE_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-project-timeline.sql');
// Stage B dependencies - same folder, so also created by its real migration.
const TIMELINE_DEPS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-project-timeline-dependencies.sql');
const TIMELINE_TICKETS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-project-timeline-ticket-links.sql');
// Web sign-in sessions - same: real migration, checked against the entity.
const REFRESH_SESSION_ENTITY = path.join(SRC, 'auth', 'refresh-session.entity.ts');
const REFRESH_SESSIONS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-refresh-sessions.sql');
// QA decision screenshots - same: real migration, checked against the entity.
const QA_REVIEW_ATTACHMENT_ENTITY = path.join(SRC, 'tasks', 'task-qa-review-attachment.entity.ts');
const QA_REVIEW_ATTACHMENTS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-qa-review-attachments.sql');
// Performance metrics tables - same: real migration, checked against the entities.
const PERFORMANCE_DIR = path.join(SRC, 'performance-metrics');
const PERFORMANCE_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-metrics.sql');
const NC_FLAG_SETTINGS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-non-compliance-flag-settings.sql');
// QA "Not ready for testing" (2026-10-27): task_qa_reviews.notReadyReason is
// dropped from what synchronize made and re-added by the real migration;
// team_settings.qaNotReadyReasons is checked with the rest of team_settings.
const QA_NOT_READY_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-qa-not-ready.sql');
const PERFORMANCE_TABLES = ['task_commitment_events', 'performance_metric_settings', 'performance_holidays'];
const JUNK_COLUMNS =['statusBeforeJunk', 'junkReason', 'junkedAt', 'junkedByUserId', 'junkedByEmail'];
// Revert QA decision columns on task_qa_reviews - same treatment as the
// Junk columns: re-added by the real migration and checked against the entity.
const QA_REVERT_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-qa-decision-revert.sql');
const QA_REVERT_COLUMNS = ['revertedByUserId', 'revertedAt', 'revertReason', 'revertedDecision'];
// PM review gate columns - same: dropped from what synchronize made, re-
// added by the real migration (after team_settings exists), then checked.
const PM_REVIEW_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-pm-review-gate.sql');
const PM_REVIEW_COLUMNS: Record<string, string[]> = {
  projects: ['pmReviewEnabled'],
  project_tasks: ['pmWaitWorkingDays'],
  task_qa_reviews: ['reminderSentAt', 'adminReminderSentAt'],
};

// Defect triage Stage 1 (2026-10-27): defect_triages is created by the real
// migration (its entity is left out of synchronize); the new columns on
// projects/project_tasks are dropped from what synchronize made and re-added
// by it; team_settings.defectTriageSettings is checked with the rest of
// team_settings. All checked against the entities below.
const DEFECT_TRIAGE_ENTITY = path.join(SRC, 'tasks', 'defect-triage.entity.ts');
const DEFECT_TRIAGE_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-defect-triage.sql');
const DEFECT_TRIAGE_COLUMNS: Record<string, string[]> = {
  projects: ['defectTriageEnabled'],
  project_tasks: ['severity', 'defectType', 'defectOrigin', 'foundInBuild', 'foundInEnvironment', 'triageStatus'],
};

// Submission checklist (defect triage Stage 2, 2026-10-27) - same: the new
// columns are dropped from what synchronize made and re-added by the real
// migration; team_settings.submissionChecklistSettings is checked with the
// rest of team_settings.
const SUBMISSION_CHECKLIST_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-submission-checklist.sql');
const SUBMISSION_CHECKLIST_COLUMNS: Record<string, string[]> = {
  projects: ['submissionChecklistEnabled'],
  task_qa_reviews: ['submissionChecklist'],
};

// Performance Tracking S1 (2026-10-28): both tables (and the status event
// triggers) come from the real migration - their entities are left out of
// synchronize; the project columns are dropped from what synchronize made
// and re-added by it. All checked against the entities below.
const TRACKING_DIR = path.join(SRC, 'performance-tracking');
const TRACKING_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-foundation.sql');
const TRACKING_TABLES = ['task_status_events', 'performance_tracking_settings'];
const TRACKING_COLUMNS: Record<string, string[]> = {
  projects: ['performanceTrackingEnabled', 'performanceTrackingSince'],
};
// Performance Tracking S2 (2026-10-28): due_date_change_requests from the
// real migration (entity left out of synchronize); the project_tasks
// columns dropped from what synchronize made and re-added by it.
const DUE_DATE_ENTITY = path.join(SRC, 'tasks', 'due-date-change-request.entity.ts');
const DUE_DATE_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-due-date-commitment.sql');
const DUE_DATE_COLUMNS: Record<string, string[]> = {
  project_tasks: ['dueDateCommittedByUserId', 'dueDateCommittedAt'],
};
// Performance Tracking S3 (2026-10-28): task_flags from the real migration
// (its folder left out of synchronize); the task_dependency_tickets columns
// dropped from what synchronize made and re-added by it.
const FLAGS_DIR = path.join(SRC, 'task-flags');
const FLAGS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-flags.sql');
const FLAGS_COLUMNS: Record<string, string[]> = {
  task_dependency_tickets: ['needByDate', 'overdueAt'],
};
// Performance Tracking S4 (2026-10-28): task_reopens from the real
// migration (entity left out of synchronize); the new columns on existing
// synchronize-made tables dropped and re-added by it. team_settings and
// performance_tracking_settings already come from migrations.
const TASK_REOPEN_ENTITY = path.join(SRC, 'tasks', 'task-reopen.entity.ts');
const QA_INTAKE_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-qa-intake.sql');
const QA_INTAKE_COLUMNS: Record<string, string[]> = {
  task_qa_reviews: ['testFailedReason', 'dependencyDeclaration', 'dependencyExempt'],
  project_tasks: ['reopenCount'],
};
// Performance Tracking S4b (2026-10-28): the project_tasks columns dropped
// from what synchronize made and re-added by the real migration.
const TASK_FIELDS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-task-fields.sql');
const TASK_FIELDS_COLUMNS: Record<string, string[]> = {
  project_tasks: ['taskType', 'requirementId', 'clientImpact', 'improvementDecision', 'improvementDecidedByUserId', 'improvementDecidedAt', 'improvementDeclineReason'],
};

// Performance Tracking B1 (2026-10-30): task_chases and task_progress_notes
// from the real migration (their folder left out of synchronize), which
// also adds the decision settings to performance_tracking_settings.
const ACTIVITY_DIR = path.join(SRC, 'task-activity');
const ACTIVITY_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-chase-notes.sql');
const ACTIVITY_TABLES = ['task_chases', 'task_progress_notes'];
// Performance Tracking B2 (2026-10-30): the snapshot and run tables (in
// the performance-tracking folder, already left out of synchronize).
const METRICS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-metrics.sql');
const METRICS_TABLES = ['performance_metric_snapshots', 'performance_metric_runs', 'performance_score_overrides'];
// B4: per-person calendar, leave, country holidays, requests (their
// folders left out of synchronize) and the new settings columns.
const CALENDAR_DIR = path.join(SRC, 'work-calendar');
const REQUESTS_DIR = path.join(SRC, 'task-requests');
const CALENDAR_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-calendar-requests.sql');
const CALENDAR_TABLES = ['person_work_calendars', 'person_leave', 'country_holidays', 'task_requests'];
// Q4: the project_tasks columns dropped from what synchronize made and
// re-added by the real migration (plus 2 settings columns).
const ESCAPED_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-escaped-defects.sql');
const ESCAPED_COLUMNS: Record<string, string[]> = {
  project_tasks: ['foundInProduction', 'escapedFromTaskId', 'productionReleaseDate', 'foundInProductionByUserId', 'foundInProductionAt'],
};
// Q5: technical reviews + evidence (their folder left out of
// synchronize) and the reviewer/rubric settings.
const TECH_REVIEWS_DIR = path.join(SRC, 'tech-reviews');
const TECH_REVIEWS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-tech-reviews.sql');
const TECH_REVIEWS_TABLES = ['tech_reviews', 'tech_review_evidence'];
// C3: weekly status reports (folder left out of synchronize) and settings.
const WEEKLY_STATUS_DIR = path.join(SRC, 'weekly-status');
const WEEKLY_STATUS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-weekly-status.sql');
// C4: task handovers (folder left out of synchronize) and the setting.
const HANDOVERS_DIR = path.join(SRC, 'task-handovers');
const HANDOVERS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-handovers.sql');
// Design handover (2026-11-12): task_handovers kind/artifacts/linkedTaskId and
// project_tasks.designHandoverId, projects.designHandoverEnabled (dropped
// from what synchronize made first).
const DESIGN_HANDOVER_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-design-handover.sql');
// O4: the task_qa_reviews columns dropped from what synchronize made and
// re-added by the real migration (plus 2 settings columns).
const ESCALATION_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-escalation-reasons.sql');
const ESCALATION_COLUMNS: Record<string, string[]> = {
  task_qa_reviews: ['escalationReasonCode', 'escalationAvoidable'],
};
// P1/P2: the releases columns dropped from what synchronize made and
// re-added by the real migration.
const RELEASE_PATH_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-release-path.sql');
// P1/P2 settings: 90-day release window, minimum 3 releases.
const RELEASE_SETTINGS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-release-settings.sql');
// P3/P4: security findings (folder left out of synchronize) and settings.
const SECURITY_DIR = path.join(SRC, 'security-findings');
// L3-L5: UAT results + satisfaction (folder left out of synchronize), the
// project_tasks tier column (dropped from what synchronize made and re-added
// by the real migration) and the settings.
const CLIENT_MEASURES_DIR = path.join(SRC, 'client-measures');
const CLIENT_MEASURES_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-client-measures.sql');
const SECURITY_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-security-findings.sql');
const RELEASE_PATH_COLUMNS = ['releasedByUserId', 'stagingSignedOffOn', 'stagingSignedOffByUserId', 'changeTicketRef'];
// P1/P2 from GitHub: the github_* tables (folder left out of synchronize)
// and the columns on releases and users (dropped from what synchronize made
// and re-added by the real migration).
const GITHUB_DIR = path.join(SRC, 'github-releases');
const GITHUB_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-github-releases.sql');
// PR helpers (2026-11-11): 3 more github_settings columns, from the real migration.
const GITHUB_PR_HELPERS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-github-pr-helpers.sql');
// "New My work screen" setting (2026-11-17): team_settings.myWorkScreen, real migration.
const MY_WORK_SCREEN_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-my-work-screen.sql');
// Multi-stage release path (2026-11-11): 2 tables + 4 columns, real migration.
const GITHUB_STAGES_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-github-release-stages.sql');
// Two apps in one repository (2026-11-18): appWorkflows + repo/app unique index, real migration.
const GITHUB_APP_WORKFLOWS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-github-app-workflows.sql');
// Delivery log details (2026-11-20): 5 github_webhook_deliveries columns, real migration.
const GITHUB_DELIVERY_DETAILS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-github-delivery-log-details.sql');
// GitHub pilot rule (2026-11-20): countGithubReleases setting, real migration.
const COUNT_GITHUB_RELEASES_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-github-releases.sql');
// Dependency tasks Stage 1 (2026-11-05): switch, task link, ticket cancel
// fields and the sync trigger - dropped from what synchronize made, re-added
// by the real migration, then checked against the entities.
const DEPENDENCY_TASKS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-dependency-tasks.sql');
const DEPENDENCY_TASKS_COLUMNS: Record<string, string[]> = {
  projects: ['dependencyTasksEnabled'],
  project_tasks: ['dependencyTicketId'],
  task_dependency_tickets: ['cancelledAt', 'cancelledByUserId', 'cancelReason', 'ownerExternal'],
};
// Dependency attachments (2026-11-13): the switch and the resolver/note
// columns (dropped from what synchronize made and re-added by the real
// migration), and task_dependency_ticket_attachments (entity left out of
// synchronize) - all checked against the entities.
const DEPENDENCY_ATTACHMENTS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-dependency-attachments.sql');
const DEPENDENCY_ATTACHMENT_ENTITY = path.join(SRC, 'task-dependency-tickets', 'task-dependency-ticket-attachment.entity.ts');
const DEPENDENCY_ATTACHMENTS_COLUMNS: Record<string, string[]> = {
  projects: ['dependencyAttachmentsEnabled'],
  task_dependency_tickets: ['resolvedByUserId', 'resolvedVia', 'resolutionNote'],
};
const GITHUB_TABLES = ['github_settings', 'github_repo_mappings', 'github_webhook_deliveries', 'github_staging_deployments', 'github_stage_deployments', 'task_stage_progress'];
const GITHUB_COLUMNS: Record<string, string[]> = {
  releases: ['source', 'githubRepo', 'githubSha', 'githubDeliveryId', 'githubReleasedByLogin', 'githubStagingDeployedOn', 'githubFilled', 'githubNotes'],
  users: ['githubLogin'],
};
// Admin-configurable artifact types (2026-11-06): artifact_types and
// artifact_type_rules from the real migration (folder left out of
// synchronize), which also turns task_qa_review_artifacts.type into varchar.
const ARTIFACT_TYPES_DIR = path.join(SRC, 'artifact-types');
const ARTIFACT_TYPES_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-artifact-types-config.sql');
const ARTIFACT_TYPES_TABLES = ['artifact_types', 'artifact_type_rules'];
// C6 meeting attendance (2026-11-11): the three meeting_* tables (folder
// left out of synchronize) and the meeting* settings columns, from the real
// migration; every column checked against the entities below.
const MEETING_DIR = path.join(SRC, 'meeting-attendance');
const MEETING_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-meeting-attendance.sql');
// Own performance figures for team members (2026-11-11): one settings column.
const OWN_METRICS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-own-metrics-visibility.sql');
// CC-009 Part B (26-11-2026): metric pages switch column + per-metric bands table.
const METRIC_PAGES_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-metric-pages.sql');
// CC-012 (26-11-2026): score preview switch column.
const SCORE_PREVIEW_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-score-preview.sql');
const MEETING_TABLES = ['meeting_occurrences', 'meeting_attendance', 'meeting_attendance_imports'];
// B3: score overrides (same folder) and the overrideRoles setting.
const SCORECARD_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-performance-tracking-scorecard.sql');
// Requirements traceability Stages 1-3 (2026-11-25): the srs_* tables (folder
// left out of synchronize) and team_settings."requirementsTree", from the
// real migration; every column checked against the entities below.
const REQUIREMENTS_DIR = path.join(SRC, 'requirements');
const REQUIREMENTS_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-requirements-s1.sql');
const REQUIREMENTS_S2_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-requirements-s2.sql');
const REQUIREMENTS_S3_MIGRATION = path.resolve(__dirname, '../../migrations/2026-11-requirements-s3.sql');
// Work-item import (2026-12-01): srs_imports, srs_import_keys and
// team_settings."requirementsImport", from the real migration.
const REQUIREMENTS_IMPORT_MIGRATION = path.resolve(__dirname, '../../migrations/2026-12-requirements-import.sql');
// [CC-022] team_settings."devStoryViewProjectIds", from the real migration.
const DEV_STORY_VIEW_MIGRATION = path.resolve(__dirname, '../../migrations/2026-12-dev-story-view.sql');
// [CC-023] team_settings."devNextStepProjectIds", from the real migration.
const DEV_NEXT_STEP_MIGRATION = path.resolve(__dirname, '../../migrations/2026-12-dev-next-step.sql');
const REQUIREMENTS_TABLES = ['srs_imports', 'srs_import_keys', 'srs_documents', 'srs_requirements', 'srs_epics', 'srs_stories', 'srs_story_requirements', 'srs_criteria', 'srs_criterion_results', 'srs_story_tickets', 'srs_ticket_criteria', 'srs_client_items', 'srs_client_item_stories', 'srs_sections', 'srs_blocks', 'srs_comments', 'srs_edit_history'];

function entityFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return entityFiles(p);
    return d.name.endsWith('.entity.ts') ? [p] : [];
  });
}

function dataSource(entities: string[]) {
  const options = { type: 'postgres' as const, ...TEST_DB, ssl: { rejectUnauthorized: false }, entities };
  assertTestDatabase(options);
  return new DataSource(options);
}

// Builds the test schema the way production got it: every existing table
// from its entity, then the client portal tables from THE REAL MIGRATION
// FILES (not from the entities), then checks the migrations match the
// portal entities column for column - so the migrations themselves are tested.
export async function buildTestSchema() {
  const all = entityFiles(SRC);
  const existing = all.filter(
    (f) => !f.startsWith(PORTAL_DIR) && !f.startsWith(TEAM_SETTINGS_DIR) && f !== TASK_ATTACHMENT_ENTITY && f !== DEPENDENCY_ATTACHMENT_ENTITY && f !== EXTERNAL_WAIT_ENTITY && f !== REFRESH_SESSION_ENTITY && f !== QA_REVIEW_ATTACHMENT_ENTITY && f !== DEFECT_TRIAGE_ENTITY && f !== DUE_DATE_ENTITY && f !== TASK_REOPEN_ENTITY && !f.startsWith(FLAGS_DIR) && !f.startsWith(ACTIVITY_DIR) && !f.startsWith(CALENDAR_DIR) && !f.startsWith(REQUESTS_DIR) && !f.startsWith(TECH_REVIEWS_DIR) && !f.startsWith(SECURITY_DIR) && !f.startsWith(CLIENT_MEASURES_DIR) && !f.startsWith(WEEKLY_STATUS_DIR) && !f.startsWith(HANDOVERS_DIR) && !f.startsWith(TIMELINE_DIR) && !f.startsWith(PERFORMANCE_DIR) && !f.startsWith(TRACKING_DIR) && !f.startsWith(GITHUB_DIR) && !f.startsWith(ARTIFACT_TYPES_DIR) && !f.startsWith(MEETING_DIR) && !f.startsWith(REQUIREMENTS_DIR),
  );
  const portal = all.filter((f) => f.startsWith(PORTAL_DIR));

  const base = dataSource(existing);
  await base.initialize();
  await base.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await base.synchronize();
  for (const file of MIGRATIONS) await base.query(fs.readFileSync(file, 'utf8'));
  // Junk columns on the existing project_tasks table: drop what synchronize
  // created from the entity and add them back with THE REAL MIGRATION, so
  // it is checked against the entity below like the portal tables.
  await base.query(
    `ALTER TABLE "project_tasks" ${JUNK_COLUMNS.map((c) => `DROP COLUMN "${c}"`).join(', ')}`,
  );
  await base.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/2026-10-task-junk.sql'), 'utf8'));
  await base.query(`ALTER TABLE "task_qa_reviews" ${QA_REVERT_COLUMNS.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  await base.query(fs.readFileSync(QA_REVERT_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(DAILY_SCRUM_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(TASK_ATTACHMENTS_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(PM_REVIEW_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(PM_REVIEW_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(TIMELINE_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(TIMELINE_DEPS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(TIMELINE_TICKETS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(EXTERNAL_WAITS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(REFRESH_SESSIONS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(QA_REVIEW_ATTACHMENTS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(PERFORMANCE_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(NC_FLAG_SETTINGS_MIGRATION, 'utf8'));
  await base.query(`ALTER TABLE "task_qa_reviews" DROP COLUMN "notReadyReason"`);
  await base.query(fs.readFileSync(QA_NOT_READY_MIGRATION, 'utf8'));
  // Safe to run twice, as its header says.
  await base.query(fs.readFileSync(QA_NOT_READY_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(DEFECT_TRIAGE_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(DEFECT_TRIAGE_MIGRATION, 'utf8'));
  // Safe to run twice too.
  await base.query(fs.readFileSync(DEFECT_TRIAGE_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(SUBMISSION_CHECKLIST_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(SUBMISSION_CHECKLIST_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(SUBMISSION_CHECKLIST_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(TRACKING_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(TRACKING_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(DUE_DATE_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(DUE_DATE_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(FLAGS_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(FLAGS_MIGRATION, 'utf8'));
  // Proposed Due dates (2026-10-28): the 'due_committed' event kind.
  await base.query(fs.readFileSync(path.resolve(__dirname, '../../migrations/2026-10-performance-tracking-proposed-dates.sql'), 'utf8'));
  for (const [table, cols] of Object.entries(QA_INTAKE_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(QA_INTAKE_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(TASK_FIELDS_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(TASK_FIELDS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(ACTIVITY_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(METRICS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(SCORECARD_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(CALENDAR_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(ESCAPED_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(ESCAPED_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(TECH_REVIEWS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(WEEKLY_STATUS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(HANDOVERS_MIGRATION, 'utf8'));
  await base.query(`ALTER TABLE "project_tasks" DROP COLUMN "designHandoverId"`);
  await base.query(`ALTER TABLE "projects" DROP COLUMN "designHandoverEnabled"`);
  await base.query(fs.readFileSync(DESIGN_HANDOVER_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(ESCALATION_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(ESCALATION_MIGRATION, 'utf8'));
  await base.query(`ALTER TABLE "releases" ${RELEASE_PATH_COLUMNS.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  await base.query(fs.readFileSync(RELEASE_PATH_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(RELEASE_SETTINGS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(SECURITY_MIGRATION, 'utf8'));
  await base.query(`ALTER TABLE "project_tasks" DROP COLUMN "clientPriorityTier"`);
  await base.query(fs.readFileSync(CLIENT_MEASURES_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(MEETING_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(OWN_METRICS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(METRIC_PAGES_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(SCORE_PREVIEW_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(GITHUB_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(GITHUB_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(GITHUB_PR_HELPERS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(GITHUB_STAGES_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(GITHUB_APP_WORKFLOWS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(GITHUB_DELIVERY_DETAILS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(COUNT_GITHUB_RELEASES_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(MY_WORK_SCREEN_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(REQUIREMENTS_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(REQUIREMENTS_S2_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(REQUIREMENTS_S3_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(REQUIREMENTS_IMPORT_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(DEV_STORY_VIEW_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(DEV_NEXT_STEP_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(DEPENDENCY_TASKS_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(DEPENDENCY_TASKS_MIGRATION, 'utf8'));
  for (const [table, cols] of Object.entries(DEPENDENCY_ATTACHMENTS_COLUMNS)) {
    await base.query(`ALTER TABLE "${table}" ${cols.map((c) => `DROP COLUMN "${c}"`).join(', ')}`);
  }
  await base.query(fs.readFileSync(DEPENDENCY_ATTACHMENTS_MIGRATION, 'utf8'));
  // Safe to run twice, as its header says.
  await base.query(fs.readFileSync(ARTIFACT_TYPES_MIGRATION, 'utf8'));
  await base.query(fs.readFileSync(ARTIFACT_TYPES_MIGRATION, 'utf8'));
  await base.destroy();

  const check = dataSource(all);
  await check.initialize();
  const problems: string[] = [];
  const portalTables = ['clients', 'client_users', 'client_team_members', 'client_tickets', 'client_requests', 'client_ticket_comments', 'client_ticket_events', 'client_ticket_attachments'];
  const portalMetas = check.entityMetadatas.filter((m) => portalTables.includes(m.tableName));
  if (portalMetas.length !== portalTables.length || portal.length !== portalTables.length) {
    problems.push(`expected ${portalTables.length} portal entities, found ${portalMetas.length} (${portal.length} files)`);
  }
  const scrumMeta = check.entityMetadatas.find((m) => m.tableName === 'team_settings');
  if (!scrumMeta) problems.push('team_settings: entity missing');
  const taskAttachmentMeta = check.entityMetadatas.find((m) => m.tableName === 'task_attachments');
  if (!taskAttachmentMeta) problems.push('task_attachments: entity missing');
  const dependencyAttachmentMeta = check.entityMetadatas.filter((m) => m.tableName === 'task_dependency_ticket_attachments');
  if (dependencyAttachmentMeta.length !== 1) problems.push('task_dependency_ticket_attachments: entity missing');
  const timelineMetas = check.entityMetadatas.filter((m) => ['project_timeline_rows', 'project_timeline_teams', 'project_timeline_dependencies', 'project_timeline_ticket_links'].includes(m.tableName));
  if (timelineMetas.length !== 4) problems.push('project_timeline_rows/_teams/_dependencies/_ticket_links: entity missing');
  const externalWaitMeta = check.entityMetadatas.find((m) => m.tableName === 'scrum_external_waits');
  if (!externalWaitMeta) problems.push('scrum_external_waits: entity missing');
  const refreshSessionMeta = check.entityMetadatas.find((m) => m.tableName === 'refresh_sessions');
  if (!refreshSessionMeta) problems.push('refresh_sessions: entity missing');
  const qaReviewAttachmentMeta = check.entityMetadatas.find((m) => m.tableName === 'task_qa_review_attachments');
  if (!qaReviewAttachmentMeta) problems.push('task_qa_review_attachments: entity missing');
  const defectTriageMeta = check.entityMetadatas.find((m) => m.tableName === 'defect_triages');
  if (!defectTriageMeta) problems.push('defect_triages: entity missing');
  const performanceMetas = check.entityMetadatas.filter((m) => PERFORMANCE_TABLES.includes(m.tableName));
  if (performanceMetas.length !== PERFORMANCE_TABLES.length) problems.push(`${PERFORMANCE_TABLES.join('/')}: entity missing`);
  const trackingMetas = check.entityMetadatas.filter((m) => TRACKING_TABLES.includes(m.tableName));
  if (trackingMetas.length !== TRACKING_TABLES.length) problems.push(`${TRACKING_TABLES.join('/')}: entity missing`);
  const dueDateMeta = check.entityMetadatas.find((m) => m.tableName === 'due_date_change_requests');
  if (!dueDateMeta) problems.push('due_date_change_requests: entity missing');
  const flagsMeta = check.entityMetadatas.find((m) => m.tableName === 'task_flags');
  if (!flagsMeta) problems.push('task_flags: entity missing');
  const reopenMeta = check.entityMetadatas.find((m) => m.tableName === 'task_reopens');
  if (!reopenMeta) problems.push('task_reopens: entity missing');
  const activityMetas = check.entityMetadatas.filter((m) => ACTIVITY_TABLES.includes(m.tableName));
  if (activityMetas.length !== ACTIVITY_TABLES.length) problems.push(`${ACTIVITY_TABLES.join('/')}: entity missing`);
  const metricsMetas = check.entityMetadatas.filter((m) => METRICS_TABLES.includes(m.tableName));
  if (metricsMetas.length !== METRICS_TABLES.length) problems.push(`${METRICS_TABLES.join('/')}: entity missing`);
  const calendarMetas = check.entityMetadatas.filter((m) => CALENDAR_TABLES.includes(m.tableName));
  if (calendarMetas.length !== CALENDAR_TABLES.length) problems.push(`${CALENDAR_TABLES.join('/')}: entity missing`);
  const weeklyStatusMeta = check.entityMetadatas.filter((m) => m.tableName === 'weekly_status_reports' || m.tableName === 'task_handovers');
  if (weeklyStatusMeta.length !== 2) problems.push('weekly_status_reports/task_handovers: entity missing');
  const techReviewMetas = check.entityMetadatas.filter((m) => TECH_REVIEWS_TABLES.includes(m.tableName));
  if (techReviewMetas.length !== TECH_REVIEWS_TABLES.length) problems.push(`${TECH_REVIEWS_TABLES.join('/')}: entity missing`);
  const securityMeta = check.entityMetadatas.filter((m) => m.tableName === 'security_findings');
  if (securityMeta.length !== 1) problems.push('security_findings: entity missing');
  const clientMetas = check.entityMetadatas.filter((m) => ['task_uat_results', 'release_satisfaction', 'task_priority_tier_events'].includes(m.tableName));
  if (clientMetas.length !== 3) problems.push('task_uat_results/release_satisfaction/task_priority_tier_events: entity missing');
  const githubMetas = check.entityMetadatas.filter((m) => GITHUB_TABLES.includes(m.tableName));
  if (githubMetas.length !== GITHUB_TABLES.length) problems.push(`${GITHUB_TABLES.join('/')}: entity missing`);
  const artifactTypeMetas = check.entityMetadatas.filter((m) => ARTIFACT_TYPES_TABLES.includes(m.tableName));
  if (artifactTypeMetas.length !== ARTIFACT_TYPES_TABLES.length) problems.push(`${ARTIFACT_TYPES_TABLES.join('/')}: entity missing`);
  const reviewArtifactMeta = check.entityMetadatas.filter((m) => m.tableName === 'task_qa_review_artifacts');
  for (const meta of [...dependencyAttachmentMeta, ...artifactTypeMetas, ...reviewArtifactMeta, ...githubMetas, ...portalMetas, ...(scrumMeta ? [scrumMeta] : []), ...(taskAttachmentMeta ? [taskAttachmentMeta] : []), ...timelineMetas, ...(externalWaitMeta ? [externalWaitMeta] : []), ...(refreshSessionMeta ? [refreshSessionMeta] : []), ...(qaReviewAttachmentMeta ? [qaReviewAttachmentMeta] : []), ...(defectTriageMeta ? [defectTriageMeta] : []), ...performanceMetas, ...trackingMetas, ...(dueDateMeta ? [dueDateMeta] : []), ...(flagsMeta ? [flagsMeta] : []), ...(reopenMeta ? [reopenMeta] : []), ...activityMetas, ...metricsMetas, ...calendarMetas, ...techReviewMetas, ...weeklyStatusMeta, ...securityMeta, ...clientMetas]) {
    const cols: Array<{ column_name: string; is_nullable: string; data_type: string; character_maximum_length: number | null }> =
      await check.query(
        `select column_name, is_nullable, data_type, character_maximum_length from information_schema.columns
         where table_schema = 'public' and table_name = $1`,
        [meta.tableName],
      );
    if (cols.length === 0) {
      problems.push(`${meta.tableName}: table missing`);
      continue;
    }
    const byName = new Map(cols.map((c) => [c.column_name, c]));
    for (const col of meta.columns) {
      const db = byName.get(col.databaseName);
      if (!db) {
        problems.push(`${meta.tableName}.${col.databaseName}: in entity, missing from migration`);
        continue;
      }
      byName.delete(col.databaseName);
      if ((db.is_nullable === 'YES') !== col.isNullable) {
        problems.push(`${meta.tableName}.${col.databaseName}: nullable mismatch (entity ${col.isNullable}, db ${db.is_nullable})`);
      }
      const expected = check.driver.normalizeType(col);
      const dbType = db.data_type;
      if (expected !== dbType) problems.push(`${meta.tableName}.${col.databaseName}: type mismatch (entity ${expected}, db ${dbType})`);
      if (col.length && Number(col.length) !== Number(db.character_maximum_length)) {
        problems.push(`${meta.tableName}.${col.databaseName}: length mismatch (entity ${col.length}, db ${db.character_maximum_length})`);
      }
    }
    for (const extra of byName.keys()) problems.push(`${meta.tableName}.${extra}: in migration, missing from entity`);
  }
  const taskMeta = check.entityMetadatas.find((m) => m.tableName === 'project_tasks')!;
  const taskCols: Array<{ column_name: string; is_nullable: string; data_type: string }> = await check.query(
    `select column_name, is_nullable, data_type from information_schema.columns where table_schema = 'public' and table_name = 'project_tasks'`,
  );
  for (const name of JUNK_COLUMNS) {
    const col = taskMeta.columns.find((c) => c.databaseName === name);
    const db = taskCols.find((c) => c.column_name === name);
    if (!col || !db) {
      problems.push(`project_tasks.${name}: missing from ${col ? 'migration' : 'entity'}`);
      continue;
    }
    if (db.is_nullable !== 'YES' || !col.isNullable) problems.push(`project_tasks.${name}: must be nullable in both`);
    if (check.driver.normalizeType(col) !== db.data_type) {
      problems.push(`project_tasks.${name}: type mismatch (entity ${check.driver.normalizeType(col)}, db ${db.data_type})`);
    }
  }
  const reviewMeta = check.entityMetadatas.find((m) => m.tableName === 'task_qa_reviews')!;
  const reviewCols: Array<{ column_name: string; is_nullable: string; data_type: string }> = await check.query(
    `select column_name, is_nullable, data_type from information_schema.columns where table_schema = 'public' and table_name = 'task_qa_reviews'`,
  );
  {
    const col = reviewMeta.columns.find((c) => c.databaseName === 'notReadyReason');
    const db = reviewCols.find((c) => c.column_name === 'notReadyReason');
    if (!col || !db) problems.push(`task_qa_reviews.notReadyReason: missing from ${col ? 'migration' : 'entity'}`);
    else if (db.is_nullable !== 'YES' || !col.isNullable || check.driver.normalizeType(col) !== db.data_type) {
      problems.push('task_qa_reviews.notReadyReason: entity and migration differ');
    }
  }
  for (const [table, cols] of [...Object.entries(PM_REVIEW_COLUMNS), ...Object.entries(DEFECT_TRIAGE_COLUMNS), ...Object.entries(SUBMISSION_CHECKLIST_COLUMNS), ...Object.entries(TRACKING_COLUMNS), ...Object.entries(DUE_DATE_COLUMNS), ...Object.entries(FLAGS_COLUMNS), ...Object.entries(QA_INTAKE_COLUMNS), ...Object.entries(TASK_FIELDS_COLUMNS), ...Object.entries(GITHUB_COLUMNS), ...Object.entries(DEPENDENCY_TASKS_COLUMNS), ...Object.entries(DEPENDENCY_ATTACHMENTS_COLUMNS)]) {
    const meta = check.entityMetadatas.find((m) => m.tableName === table)!;
    const dbCols: Array<{ column_name: string; is_nullable: string; data_type: string }> = await check.query(
      `select column_name, is_nullable, data_type from information_schema.columns where table_schema = 'public' and table_name = $1`,
      [table],
    );
    for (const name of cols) {
      const col = meta.columns.find((c) => c.databaseName === name);
      const db = dbCols.find((c) => c.column_name === name);
      if (!col || !db) {
        problems.push(`${table}.${name}: missing from ${col ? 'migration' : 'entity'}`);
        continue;
      }
      if ((db.is_nullable === 'YES') !== col.isNullable) problems.push(`${table}.${name}: nullable mismatch`);
      if (check.driver.normalizeType(col) !== db.data_type) {
        problems.push(`${table}.${name}: type mismatch (entity ${check.driver.normalizeType(col)}, db ${db.data_type})`);
      }
    }
  }
  // C6: every column of the meeting_* entities, and the meeting* settings.
  for (const table of [...MEETING_TABLES, 'performance_tracking_settings']) {
    const meta = check.entityMetadatas.find((m) => m.tableName === table);
    if (!meta) {
      problems.push(`${table}: entity missing`);
      continue;
    }
    const dbCols: Array<{ column_name: string; is_nullable: string; data_type: string }> = await check.query(
      `select column_name, is_nullable, data_type from information_schema.columns where table_schema = 'public' and table_name = $1`,
      [table],
    );
    const cols = meta.columns.filter((c) => table !== 'performance_tracking_settings' || c.databaseName.startsWith('meeting'));
    if (table === 'performance_tracking_settings' && cols.length !== 11) problems.push(`performance_tracking_settings: expected 11 meeting* columns, entity has ${cols.length}`);
    for (const col of cols) {
      const db = dbCols.find((c) => c.column_name === col.databaseName);
      if (!db) {
        problems.push(`${table}.${col.databaseName}: missing from migration`);
        continue;
      }
      if ((db.is_nullable === 'YES') !== col.isNullable) problems.push(`${table}.${col.databaseName}: nullable mismatch`);
      if (check.driver.normalizeType(col) !== db.data_type) problems.push(`${table}.${col.databaseName}: type mismatch (entity ${check.driver.normalizeType(col)}, db ${db.data_type})`);
    }
    if (table !== 'performance_tracking_settings') {
      for (const db of dbCols) if (!meta.columns.some((c) => c.databaseName === db.column_name)) problems.push(`${table}.${db.column_name}: missing from entity`);
    }
  }
  // Requirements: every column of the srs_* entities, both ways.
  for (const table of REQUIREMENTS_TABLES) {
    const meta = check.entityMetadatas.find((m) => m.tableName === table);
    if (!meta) {
      problems.push(`${table}: entity missing`);
      continue;
    }
    const dbCols: Array<{ column_name: string; is_nullable: string; data_type: string }> = await check.query(
      `select column_name, is_nullable, data_type from information_schema.columns where table_schema = 'public' and table_name = $1`,
      [table],
    );
    for (const col of meta.columns) {
      const db = dbCols.find((c) => c.column_name === col.databaseName);
      if (!db) {
        problems.push(`${table}.${col.databaseName}: missing from migration`);
        continue;
      }
      if ((db.is_nullable === 'YES') !== col.isNullable) problems.push(`${table}.${col.databaseName}: nullable mismatch`);
      if (check.driver.normalizeType(col) !== db.data_type) problems.push(`${table}.${col.databaseName}: type mismatch (entity ${check.driver.normalizeType(col)}, db ${db.data_type})`);
    }
    for (const db of dbCols) if (!meta.columns.some((c) => c.databaseName === db.column_name)) problems.push(`${table}.${db.column_name}: missing from entity`);
  }
  for (const name of QA_REVERT_COLUMNS) {
    const col = reviewMeta.columns.find((c) => c.databaseName === name);
    const db = reviewCols.find((c) => c.column_name === name);
    if (!col || !db) {
      problems.push(`task_qa_reviews.${name}: missing from ${col ? 'migration' : 'entity'}`);
      continue;
    }
    if (db.is_nullable !== 'YES' || !col.isNullable) problems.push(`task_qa_reviews.${name}: must be nullable in both`);
    if (check.driver.normalizeType(col) !== db.data_type) {
      problems.push(`task_qa_reviews.${name}: type mismatch (entity ${check.driver.normalizeType(col)}, db ${db.data_type})`);
    }
  }
  await check.destroy();
  if (problems.length) throw new Error(`Migrations do not match the entities:\n  ${problems.join('\n  ')}`);
}
