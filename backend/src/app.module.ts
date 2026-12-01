import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { User } from './users/user.entity';
import { Issue } from './issues/issue.entity';
import { Project } from './projects/project.entity';
import { DailyUpdate } from './daily-updates/daily-update.entity';
import { TeamsSubscription } from './teams-integration/teams-subscription.entity';
import { RegressionTestRun } from './regression-testing/regression-test-run.entity';
import { Sprint } from './sprints/sprint.entity';
import { WeeklyReport } from './reports/weekly-report.entity';
import { Dependency } from './dependencies/dependency.entity';
import { Evidence } from './evidence/evidence.entity';
import { AuditLog } from './audit/audit-log.entity';
import { ProjectModule } from './modules/project-module.entity';
import { TestCase } from './test-cases/test-case.entity';
import { TestCaseCustomField } from './test-cases/test-case-custom-field.entity';
import { TestCaseTemplateSettings } from './test-cases/test-case-template-settings.entity';
import { TestExecution } from './test-cases/test-execution.entity';
import { SlaConfig } from './sla/sla-config.entity';
import { PerformanceScoringConfig } from './performance-scoring/performance-scoring-config.entity';
import { OverduePenaltyTier } from './performance-scoring/overdue-penalty-tier.entity';
import { Tenant } from './tenants/tenant.entity';
import { Client } from './client-portal/client.entity';
import { ClientUser } from './client-portal/client-user.entity';
import { ClientTeamMember } from './client-portal/client-team-member.entity';
import { ClientTicket } from './client-portal/client-ticket.entity';
import { ClientRequest } from './client-portal/client-request.entity';
import { ClientTicketComment } from './client-portal/client-ticket-comment.entity';
import { ClientTicketEvent } from './client-portal/client-ticket-event.entity';
import { ClientTicketAttachment } from './client-portal/client-ticket-attachment.entity';
import { TaskAttachment } from './tasks/task-attachment.entity';
import { ClientPortalModule } from './client-portal/client-portal.module';
import { TimeEntry } from './time-sheets/time-entry.entity';
import { IssueCategoryOption } from './issue-categories/issue-category.entity';
import { Team } from './teams/team.entity';
import { Label } from './labels/label.entity';
import { ProjectPlanEntry } from './project-planning/project-plan-entry.entity';
import { Phase } from './phases/phase.entity';
import { ProjectTask } from './tasks/project-task.entity';
import { TaskStatusPercent } from './task-status-config/task-status-percent.entity';
import { KpiConfig } from './kpi/kpi-config.entity';
import { KpiPeriodScore } from './kpi/kpi-period-score.entity';
import { TaskDependencyTicket } from './task-dependency-tickets/task-dependency-ticket.entity';
import { TaskDependencyTicketAttachment } from './task-dependency-tickets/task-dependency-ticket-attachment.entity';
import { TaskQaReview } from './task-qa-reviews/task-qa-review.entity';
import { TaskQaReviewArtifact } from './task-qa-reviews/task-qa-review-artifact.entity';
import { TaskQaReviewQaArtifact } from './task-qa-reviews/task-qa-review-qa-artifact.entity';
import { TaskDefectArtifact } from './tasks/task-defect-artifact.entity';
import { TaskBlockingDefect } from './tasks/task-blocking-defect.entity';
import { DefectTriage } from './tasks/defect-triage.entity';
import { DueDateChangeRequest } from './tasks/due-date-change-request.entity';
import { TaskFlag } from './task-flags/task-flag.entity';
import { TaskReopen } from './tasks/task-reopen.entity';
import { TaskChase } from './task-activity/task-chase.entity';
import { TaskProgressNote } from './task-activity/task-progress-note.entity';
import { PerformanceMetricSnapshot } from './performance-tracking/metrics/performance-metric-snapshot.entity';
import { PerformanceMetricRun } from './performance-tracking/metrics/performance-metric-run.entity';
import { PerformanceScoreOverride } from './performance-tracking/scorecard/performance-score-override.entity';
import { PerformanceMetricBand } from './performance-tracking/metric-pages/performance-metric-band.entity';
import { PersonWorkCalendar } from './work-calendar/person-work-calendar.entity';
import { PersonLeave } from './work-calendar/person-leave.entity';
import { CountryHoliday } from './work-calendar/country-holiday.entity';
import { TaskRequest } from './task-requests/task-request.entity';
import { TaskRequestsModule } from './task-requests/task-requests.module';
import { TechReview } from './tech-reviews/tech-review.entity';
import { TechReviewEvidence } from './tech-reviews/tech-review-evidence.entity';
import { TechReviewsModule } from './tech-reviews/tech-reviews.module';
import { SecurityFinding } from './security-findings/security-finding.entity';
import { SecurityFindingsModule } from './security-findings/security-findings.module';
import { TaskUatResult } from './client-measures/task-uat-result.entity';
import { ReleaseSatisfaction } from './client-measures/release-satisfaction.entity';
import { TaskPriorityTierEvent } from './client-measures/task-priority-tier-event.entity';
import { MeetingOccurrence } from './meeting-attendance/meeting-occurrence.entity';
import { MeetingAttendance } from './meeting-attendance/meeting-attendance.entity';
import { MeetingAttendanceImport } from './meeting-attendance/meeting-attendance-import.entity';
import { GithubRepoMapping, GithubSettings, GithubStagingDeployment, GithubStageDeployment, GithubWebhookDelivery, TaskStageProgress } from './github-releases/github-releases.entity';
import { GithubReleasesModule } from './github-releases/github-releases.module';
import { ClientMeasuresModule } from './client-measures/client-measures.module';
import { WeeklyStatusReport } from './weekly-status/weekly-status-report.entity';
import { WeeklyStatusModule } from './weekly-status/weekly-status.module';
import { TaskHandover } from './task-handovers/task-handover.entity';
import { TaskHandoversModule } from './task-handovers/task-handovers.module';
import { Role } from './permissions/role.entity';
import { RolePermission } from './permissions/role-permission.entity';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { IssuesModule } from './issues/issues.module';
import { ProjectsModule } from './projects/projects.module';
import { DailyUpdatesModule } from './daily-updates/daily-updates.module';
import { TeamsIntegrationModule } from './teams-integration/teams-integration.module';
import { RegressionTestingModule } from './regression-testing/regression-testing.module';
import { SprintsModule } from './sprints/sprints.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ReportsModule } from './reports/reports.module';
import { DependenciesModule } from './dependencies/dependencies.module';
import { EvidenceModule } from './evidence/evidence.module';
import { AuditModule } from './audit/audit.module';
import { ModulesModule } from './modules/modules.module';
import { TestCasesModule } from './test-cases/test-cases.module';
import { SlaModule } from './sla/sla.module';
import { PerformanceScoringModule } from './performance-scoring/performance-scoring.module';
import { PerformanceDashboardModule } from './performance-dashboard/performance-dashboard.module';
import { AiAssistModule } from './ai-assist/ai-assist.module';
import { TenantsModule } from './tenants/tenants.module';
import { TimeSheetsModule } from './time-sheets/time-sheets.module';
import { IssueCategoriesModule } from './issue-categories/issue-categories.module';
import { TeamsModule } from './teams/teams.module';
import { LabelsModule } from './labels/labels.module';
import { ProjectPlanningModule } from './project-planning/project-planning.module';
import { PhasesModule } from './phases/phases.module';
import { ProjectTeam } from './project-teams/project-team.entity';
import { ProjectTeamsModule } from './project-teams/project-teams.module';
import { TasksModule } from './tasks/tasks.module';
import { TaskStatusConfigModule } from './task-status-config/task-status-config.module';
import { TaskDependencyTicketsModule } from './task-dependency-tickets/task-dependency-tickets.module';
import { TaskQaReviewsModule } from './task-qa-reviews/task-qa-reviews.module';
import { PeerReviewsModule } from './peer-reviews/peer-reviews.module';
import { OpsModule } from './ops/ops.module';
import { KpiModule } from './kpi/kpi.module';
import { NonComplianceReportModule } from './non-compliance-report/non-compliance-report.module';
import { PerformanceMetricsModule } from './performance-metrics/performance-metrics.module';
import { DevNextStepModule } from './dev-next-step/dev-next-step.module';
import { TaskCommitmentEvent } from './performance-metrics/task-commitment-event.entity';
import { PerformanceMetricSettings } from './performance-metrics/performance-metric-settings.entity';
import { PerformanceHoliday } from './performance-metrics/performance-holiday.entity';
import { PerformanceTrackingModule } from './performance-tracking/performance-tracking.module';
import { MeetingAttendanceModule } from './meeting-attendance/meeting-attendance.module';
import { TaskFlagsModule } from './task-flags/task-flags.module';
import { TaskActivityModule } from './task-activity/task-activity.module';
import { PerformanceTrackingSettings } from './performance-tracking/performance-tracking-settings.entity';
import { TaskStatusEvent } from './performance-tracking/task-status-event.entity';
import { PermissionsModule } from './permissions/permissions.module';
import { Release } from './release-logs/release.entity';
import { ReleaseItem } from './release-logs/release-item.entity';
import { ReleaseLogsModule } from './release-logs/release-logs.module';
import { StatusReviewModule } from './status-review/status-review.module';
import { DailyScrumModule } from './daily-scrum/daily-scrum.module';
import { TeamSettings } from './team-settings/team-settings.entity';
import { MyWorkScreenModule } from './my-work-screen/my-work-screen.module';
import { RequirementsModule, REQUIREMENTS_ENTITIES } from './requirements/requirements.module';
import { ScrumExternalWait } from './daily-scrum/scrum-external-wait.entity';
import { ProjectTimelineRow } from './project-timeline/project-timeline-row.entity';
import { ProjectTimelineTeam } from './project-timeline/project-timeline-team.entity';
import { ProjectTimelineDependency } from './project-timeline/project-timeline-dependency.entity';
import { ProjectTimelineTicketLink } from './project-timeline/project-timeline-ticket-link.entity';
import { ArtifactType } from './artifact-types/artifact-type.entity';
import { ArtifactTypeRule } from './artifact-types/artifact-type-rule.entity';
import { ProjectTimelineModule } from './project-timeline/project-timeline.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { UserNotification } from './user-notifications/user-notification.entity';
import { UserNotificationsModule } from './user-notifications/user-notifications.module';
import { SearchModule } from './search/search.module';
import { RefreshSession } from './auth/refresh-session.entity';
import { TaskQaReviewAttachment } from './tasks/task-qa-review-attachment.entity';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST'),
        port: config.get<number>('DB_PORT', 5432),
        username: config.get<string>('DB_USERNAME'),
        password: config.get<string>('DB_PASSWORD'),
        database: config.get<string>('DB_NAME'),
        entities: [
          UserNotification,
          RefreshSession,
          TaskQaReviewAttachment,
          User,
          Issue,
          Project,
          DailyUpdate,
          TeamsSubscription,
          RegressionTestRun,
          Sprint,
          WeeklyReport,
          Dependency,
          Evidence,
          AuditLog,
          ProjectModule,
          TestCase,
          TestCaseCustomField,
          TestCaseTemplateSettings,
          TestExecution,
          SlaConfig,
          PerformanceScoringConfig,
          OverduePenaltyTier,
          Tenant,
          TimeEntry,
          IssueCategoryOption,
          Team,
          Label,
          ProjectPlanEntry,
          Phase,
          ProjectTeam,
          ProjectTask,
          TaskStatusPercent,
          TaskDependencyTicket,
          TaskQaReview,
          TaskQaReviewArtifact,
          TaskQaReviewQaArtifact,
          TaskDefectArtifact,
          TaskBlockingDefect,
          DefectTriage,
          DueDateChangeRequest,
          TaskFlag,
          TaskReopen,
          TaskChase,
          TaskProgressNote,
          PerformanceMetricSnapshot,
          PerformanceMetricRun,
          PerformanceScoreOverride,
          PerformanceMetricBand,
          PersonWorkCalendar,
          PersonLeave,
          CountryHoliday,
          TaskRequest,
          TechReview,
          TechReviewEvidence,
          SecurityFinding,
          TaskUatResult,
          MeetingOccurrence,
          MeetingAttendance,
          MeetingAttendanceImport,
          ...REQUIREMENTS_ENTITIES,
          ReleaseSatisfaction,
          TaskPriorityTierEvent,
          GithubSettings,
          GithubRepoMapping,
          GithubWebhookDelivery,
          GithubStagingDeployment,
          GithubStageDeployment,
          TaskStageProgress,
          WeeklyStatusReport,
          TaskHandover,
          KpiConfig,
          KpiPeriodScore,
          Role,
          RolePermission,
          Release,
          ReleaseItem,
          Client,
          ClientUser,
          ClientTeamMember,
          ClientTicket,
          ClientRequest,
          ClientTicketComment,
          ClientTicketEvent,
          ClientTicketAttachment,
          TaskAttachment,
          TaskDependencyTicketAttachment,
          TeamSettings,
          TaskCommitmentEvent,
          PerformanceMetricSettings,
          PerformanceHoliday,
          PerformanceTrackingSettings,
          TaskStatusEvent,
          ScrumExternalWait,
          ProjectTimelineRow,
          ProjectTimelineTeam,
          ProjectTimelineDependency,
          ProjectTimelineTicketLink,
          ArtifactType,
          ArtifactTypeRule,
        ],
        // synchronize auto-creates tables from entities. Great for
        // learning/dev, but turn this OFF and use migrations in production.
        synchronize: false,
        // Supabase requires SSL. rejectUnauthorized: false is the standard
        // setting for Supabase's connection pooler / direct connection.
        ssl: { rejectUnauthorized: false },
      }),
    }),
    UsersModule,
    AuthModule,
    ClientPortalModule,
    IssuesModule,
    ProjectsModule,
    DailyUpdatesModule,
    TeamsIntegrationModule,
    RegressionTestingModule,
    SprintsModule,
    NotificationsModule,
    ReportsModule,
    DependenciesModule,
    EvidenceModule,
    AuditModule,
    ModulesModule,
    TestCasesModule,
    UserNotificationsModule,
    SearchModule,
    SlaModule,
    PerformanceScoringModule,
    PerformanceDashboardModule,
    AiAssistModule,
    TenantsModule,
    TimeSheetsModule,
    IssueCategoriesModule,
    TeamsModule,
    LabelsModule,
    ProjectPlanningModule,
    PhasesModule,
    ProjectTeamsModule,
    TasksModule,
    TaskStatusConfigModule,
    TaskDependencyTicketsModule,
    TaskQaReviewsModule,
    PeerReviewsModule,
    OpsModule,
    KpiModule,
    NonComplianceReportModule,
    PerformanceMetricsModule,
    DevNextStepModule,
    PerformanceTrackingModule,
    MeetingAttendanceModule,
    TaskFlagsModule,
    TaskActivityModule,
    TaskRequestsModule,
    TechReviewsModule,
    SecurityFindingsModule,
    ClientMeasuresModule,
    WeeklyStatusModule,
    TaskHandoversModule,
    MyWorkScreenModule,
    RequirementsModule,
    PermissionsModule,
    ReleaseLogsModule,
    GithubReleasesModule,
    StatusReviewModule,
    DailyScrumModule,
    ProjectTimelineModule,
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60000, limit: 20 }]),
  ],
})
export class AppModule {}
