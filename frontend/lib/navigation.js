import {
  LayoutDashboard,
  Ticket,
  FolderKanban,
  ClipboardEdit,
  Users,
  GitBranch,
  FileBarChart,
  MessagesSquare,
  Radio,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Workflow,
  Timer,
  ShieldAlert,
  TrendingUp,
  SlidersHorizontal,
  CalendarClock,
  CalendarCheck,
  Globe,
  FileSpreadsheet,
  Layers,
  UsersRound,
  Tag,
  CalendarRange,
  Boxes,
  GitBranchPlus,
  Percent,
  Inbox,
  ListTodo,
  ListChecks,
  FlaskConical,
  RotateCcw,
  Gauge,
  Award,
  LayoutGrid,
  Bug,
  AlertTriangle,
  ArchiveX,
  AlertOctagon,
  BookOpen,
  PackageCheck,
  LifeBuoy,
  UserCheck,
  Scale,
  ShieldQuestion,
  GanttChart,
  ListTree,
} from 'lucide-react';

// Single source of truth for the sidebar and the command palette.
//
// `roles` is exactly who saw each entry before the nav was grouped -
// grouping is visual only and must never widen or narrow access. Every
// entry here is also enforced by the page itself and by the backend; the
// nav only hides entry points a role can't use. Before changing a role
// list, check the matching controller (role rules differ module to
// module - see the comments below for the ones that aren't obvious).
//
// Developer/Designer/DevOps get no sidebar at all (confirmed with the user
// 2026-10-06 - they keep their minimal header), so they don't appear here.

const ADMIN = 'admin';
const PM = 'program_manager';
const EXEC = 'executive';
const QA = 'qa';
const CLIENT = 'client';
// Business Analyst (2026-11-25): Requirements only (backend BaScopeGuard).
const BA = 'ba';

export const NAV_SECTIONS = [
  {
    id: 'work',
    title: 'My Work',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: [ADMIN, PM, EXEC, QA, CLIENT] },
      // Client sees only their own tasks - /tasks/mine self-scopes for everyone.
      { href: '/tasks/mine', label: 'My Tasks', icon: ListTodo, roles: [ADMIN, PM, EXEC, QA, CLIENT], countKey: 'myTasks' },
      // Clients only ever see their own tickets, so it lives under My Work for them.
      { href: '/issues', label: 'My Tickets', icon: Ticket, roles: [CLIENT] },
      // QA sees their own defects; Admin/PM see every QA person's
      // (TasksService.findDefectQueue()).
      { href: '/tasks/my-defects', label: 'My Defects', icon: Bug, roles: [ADMIN, PM, QA], countKey: 'myDefects' },
      { href: '/daily-update', label: 'Daily Update', icon: ClipboardEdit, roles: [ADMIN, PM, QA] },
      // Daily Scrum - QA gets their own summary (Developer/Designer/DevOps
      // get it in their minimal header); PM/Executive/Admin get the Team and
      // Individual tabs (Stage 3). Matches DailyScrumController's
      // ROLES_ALLOWED_TO_VIEW_OWN_SCRUM + ROLES_ALLOWED_TO_VIEW_TEAM_SCRUM.
      { href: '/daily-scrum', label: 'Daily Scrum', icon: CalendarCheck, roles: [ADMIN, PM, EXEC, QA] },
      // QA has no involvement in Time Sheets; Executive gets the report-only view.
      { href: '/time-sheets', label: 'Time Sheets', icon: Timer, roles: [ADMIN, PM, EXEC] },
    ],
  },
  {
    id: 'team',
    title: 'Team',
    items: [
      { href: '/tasks/team', label: 'Team Tasks', icon: ListChecks, roles: [ADMIN, PM, EXEC] },
      // Admin is view-only on the backlog and interventions; PM acts.
      { href: '/tasks/backlog', label: 'Task Backlog', icon: Inbox, roles: [ADMIN, PM] },
      // PM review gate (2026-10-13) - matches PmReviewsController's PM_REVIEW_ROLES.
      { href: '/tasks/pm-review', label: 'PM Review', icon: UserCheck, roles: [ADMIN, PM], countKey: 'pmReview' },
      // Defect triage (2026-10-27) - matches DefectTriageController's DEFECT_DISPUTE_DECIDE_ROLES.
      { href: '/tasks/defect-disputes', label: 'Defect Disputes', icon: Scale, roles: [ADMIN, PM], countKey: 'defectDisputes' },
      // Performance Tracking S2 (2026-10-28) - matches DUE_DATE_DECIDE_ROLES.
      { href: '/tasks/due-date-changes', label: 'Date Changes', icon: CalendarClock, roles: [ADMIN, PM], countKey: 'dueDateChanges' },
      { href: '/tasks/escalations', label: 'Interventions', icon: AlertTriangle, roles: [ADMIN, PM] },
      // Matches TasksController.ROLES_ALLOWED_TO_VIEW_JUNK - PM restores, Admin views.
      { href: '/tasks/junk', label: 'Junk', icon: ArchiveX, roles: [ADMIN, PM] },
      // Matches TasksController.ROLES_ALLOWED_TO_VIEW_QA_QUEUE.
      { href: '/tasks/qa-review', label: 'QA Review', icon: FlaskConical, roles: [ADMIN, PM, EXEC, QA], countKey: 'qaReview' },
      { href: '/issues', label: 'Issues', icon: Ticket, roles: [ADMIN, PM, QA] },
      { href: '/dependencies', label: 'Dependency', icon: Workflow, roles: [ADMIN, PM, EXEC, QA] },
      // Project Timeline (2026-10-16) - matches ProjectTimelineController: PM and
      // Admin edit, Executive view only.
      { href: '/project-timeline', label: 'Project Timeline', icon: GanttChart, roles: [ADMIN, PM, EXEC] },
      // Requirements traceability (2026-11-25) - matches canViewRequirements
      // (QA and BA: own projects, scoped by the backend). Only while the
      // requirements_tree switch is ON (GET /requirements/me). The only
      // entry a BA ever gets.
      { href: '/requirements', label: 'Requirements', icon: ListTree, roles: [ADMIN, PM, EXEC, QA, BA], requirements: true },
    ],
  },
  {
    id: 'quality',
    title: 'Quality',
    items: [
      { href: '/qa/test-cases', label: 'Test Cases', icon: ClipboardCheck, roles: [ADMIN, PM, QA] },
      { href: '/admin/showstopper-review', label: 'Showstopper Review', icon: ShieldAlert, roles: [ADMIN, PM, QA] },
      // PM only for now - same check as pages/release-log and
      // ReleaseLogsController.assertIsPm; widen all three together.
      { href: '/release-log', label: 'Release Log', icon: PackageCheck, roles: [PM] },
    ],
  },
  {
    id: 'projects',
    title: 'Projects',
    items: [
      { href: '/admin/projects', label: 'Projects', icon: FolderKanban, roles: [ADMIN, PM, EXEC, QA] },
      // View for Admin/Executive/PM; create/edit is narrower inside each page.
      { href: '/project-planning', label: 'Project Planning', icon: CalendarRange, roles: [ADMIN, PM, EXEC] },
      { href: '/project-modules', label: 'Project Modules', icon: Boxes, roles: [ADMIN, PM, EXEC] },
      { href: '/project-phases', label: 'Project Phases', icon: GitBranchPlus, roles: [ADMIN, PM, EXEC] },
      { href: '/project-teams', label: 'Project Teams', icon: UsersRound, roles: [ADMIN, PM, EXEC] },
    ],
  },
  {
    id: 'insights',
    title: 'Insights',
    items: [
      // ownMetrics: QA (and other non-PM/Admin/Exec roles) see these only when an
      // Admin allows own figures for their role (GET /own-metrics-visibility/me).
      { href: '/performance-dashboard', label: 'Performance', icon: TrendingUp, roles: [ADMIN, PM, EXEC, QA], ownMetrics: true },
      // /kpi/me vs /kpi/report decides what each role sees behind this.
      { href: '/kpi', label: 'KPI Dashboard', icon: Gauge, roles: [ADMIN, PM, EXEC, QA], ownMetrics: true },
      { href: '/kpi/matrix', label: 'KPI Matrix', icon: LayoutGrid, roles: [ADMIN, PM, EXEC] },
      { href: '/reports/non-compliance', label: 'Non-Compliance Report', icon: AlertOctagon, roles: [ADMIN, PM, EXEC] },
      // Performance Tracking (B3, 2026-10-30) - matches SCORECARD_ALL_ROLES.
      { href: '/performance-tracking/scorecard', label: 'Performance Scorecard', icon: Award, roles: [ADMIN, PM, EXEC] },
      // Weekly figures (2026-11-24) - Programme Manager + Executive (2026-11-30) ONLY, matches WEEKLY_FIGURES_ROLES (everyone else gets 403).
      { href: '/performance-tracking/weekly-figures', label: 'Weekly figures', icon: CalendarRange, roles: [PM, EXEC] },
      // Performance Tracking Q5 (2026-10-30) - matches TECH_REVIEW_SEE_ALL_ROLES (developers see their own via the scorecard link).
      { href: '/performance-tracking/tech-reviews', label: 'Technical Review', icon: ClipboardCheck, roles: [ADMIN, PM, EXEC] },
      // Performance Tracking P3/P4 (2026-10-30) - SECURITY_SEE_ALL_ROLES + the default securityRoles (QA); developers use the header link.
      { href: '/performance-tracking/security-findings', label: 'Security Findings', icon: ShieldAlert, roles: [ADMIN, PM, EXEC, QA], ownMetrics: true },
      // Performance Tracking C3 (2026-10-30) - WEEKLY_STATUS_TEAM_ROLES see the team;
      // QA files their own (WEEKLY_STATUS_SUBMIT_ROLES, 2026-11-15).
      { href: '/weekly-status', label: 'Weekly Status Reports', icon: ClipboardList, roles: [ADMIN, PM, EXEC, QA] },
      { href: '/admin/reports', label: 'Weekly Reports', icon: FileBarChart, roles: [ADMIN, EXEC] },
    ],
  },
  {
    id: 'setup',
    title: 'Setup',
    items: [
      // Same boundary as IssuesBulkService.isAllowedToBulkImportExport.
      { href: '/admin/issues-bulk', label: 'Bulk Import/Export', icon: FileSpreadsheet, roles: [ADMIN, PM] },
      { href: '/admin/issue-categories', label: 'Issue Categories', icon: Layers, roles: [ADMIN, PM] },
      { href: '/admin/teams', label: 'Teams', icon: UsersRound, roles: [ADMIN, PM] },
      { href: '/admin/labels', label: 'Labels', icon: Tag, roles: [ADMIN, PM] },
      // Admin/Executive/PM while it's being reviewed - same VIEW_ROLES as pages/sop.js.
      { href: '/sop', label: 'Tracker SOP', icon: BookOpen, roles: [ADMIN, PM, EXEC] },
    ],
  },
  {
    id: 'admin',
    title: 'Admin',
    items: [
      { href: '/admin/users', label: 'Users', icon: Users, roles: [ADMIN] },
      { href: '/admin/sprints', label: 'Sprints', icon: GitBranch, roles: [ADMIN] },
      { href: '/admin/sla-config', label: 'SLA Configuration', icon: Timer, roles: [ADMIN] },
      { href: '/admin/performance-scoring-config', label: 'Performance Scoring', icon: SlidersHorizontal, roles: [ADMIN] },
      { href: '/admin/team-updates', label: 'Team Updates', icon: MessagesSquare, roles: [ADMIN] },
      { href: '/admin/teams-integration', label: 'Teams Integration', icon: Radio, roles: [ADMIN] },
      { href: '/admin/regression-testing', label: 'Regression Testing', icon: CheckSquare, roles: [ADMIN] },
      { href: '/admin/task-status-config', label: 'Task Status Config', icon: Percent, roles: [ADMIN] },
      // PM review gate (2026-10-13) - Admin only, matches PmReviewsController.
      { href: '/admin/pm-review-settings', label: 'PM Review Settings', icon: UserCheck, roles: [ADMIN] },
      // Matches DailyScrumController.ROLES_ALLOWED_TO_EDIT_SCRUM_SETTINGS -
      // the one Admin-section page Program Manager also gets (2026-10-12).
      { href: '/admin/daily-scrum-settings', label: 'Daily Scrum Settings', icon: CalendarClock, roles: [ADMIN, PM] },
      // Matches PerformanceMetricsController.ROLES_ALLOWED_TO_EDIT_METRIC_SETTINGS (2026-10-27).
      { href: '/admin/performance-metrics-settings', label: 'Performance Metrics Settings', icon: SlidersHorizontal, roles: [ADMIN, PM] },
      // QA "Not ready for testing" reasons (2026-10-27) - matches
      // QaReviewSettingsController's ROLES_ALLOWED_TO_EDIT_NOT_READY_REASONS.
      { href: '/admin/qa-review-settings', label: 'QA Review Settings', icon: FlaskConical, roles: [ADMIN, PM] },
      // Defect triage (2026-10-27) - matches DEFECT_TRIAGE_SETTINGS_ROLES.
      { href: '/admin/defect-triage-settings', label: 'Defect Triage Settings', icon: ShieldQuestion, roles: [ADMIN, PM] },
      // Defect triage Stage 2 (2026-10-27) - matches SUBMISSION_CHECKLIST_SETTINGS_ROLES.
      { href: '/admin/submission-checklist-settings', label: 'Submission Checklist Settings', icon: ListChecks, roles: [ADMIN, PM] },
      // Performance Tracking (B1, 2026-10-30) - matches PERFORMANCE_TRACKING_SETTINGS_ROLES.
      { href: '/admin/performance-tracking-settings', label: 'Performance Tracking Settings', icon: SlidersHorizontal, roles: [ADMIN, PM] },
      // Dependency tasks switch (2026-11-05) - matches DEPENDENCY_TASKS_SWITCH_ROLES.
      { href: '/admin/dependency-tasks-settings', label: 'Dependency Tasks', icon: GitBranch, roles: [ADMIN, PM] },
      // Hand over to development switch (2026-11-12) - matches DESIGN_HANDOVER_SWITCH_ROLES.
      { href: '/admin/design-handover-settings', label: 'Hand over to development', icon: GitBranch, roles: [ADMIN, PM] },
      // "New My work screen" (2026-11-17) - matches MY_WORK_SCREEN_ROLES.
      { href: '/admin/my-work-screen-settings', label: 'New My work screen', icon: LayoutDashboard, roles: [ADMIN, PM] },
      // Requirements switch (2026-11-25) - matches REQUIREMENTS_SETTINGS_ROLES.
      { href: '/admin/requirements-settings', label: 'Requirements Settings', icon: ListTree, roles: [ADMIN, PM] },
      // Performance Tracking B4 (2026-10-30) - matches WorkCalendarService.assertEditor.
      { href: '/admin/work-calendars', label: 'Work Calendars', icon: CalendarClock, roles: [ADMIN, PM] },
      // P1/P2 from GitHub (2026-11-02) - matches GithubReleasesController.editor.
      { href: '/admin/github-releases', label: 'GitHub Releases', icon: GitBranch, roles: [ADMIN, PM] },
      { href: '/admin/rollback', label: 'Rollback', icon: RotateCcw, roles: [ADMIN] },
    ],
  },
];

// Gated by isPlatformSuperadmin, which is orthogonal to role.
const PLATFORM_SECTION = {
  id: 'platform',
  title: 'Platform',
  items: [{ href: '/platform/tenants', label: 'Platform Tenants', icon: Globe }],
};

// Client portal tickets (Stage 2). Not role-based: shown to Admin/PM and
// to anyone on a client team, as reported by GET /client-portal/me
// (`canSeeClientTickets`) - the backend scopes the tickets themselves.
export const CLIENT_TICKETS_ITEM = { href: '/client-tickets', label: 'Client tickets', icon: LifeBuoy };

// Sections (with their items filtered) visible to this user, empty
// sections dropped. `clientTickets` adds the Client tickets entry to My Work.
// `ownMetrics` = may this user see their own performance figures (2026-11-11).
// `requirements` = the requirements_tree switch is ON for this user (2026-11-25).
export function navSectionsFor(user, { clientTickets = false, ownMetrics = false, requirements = false } = {}) {
  if (!user) return [];
  const wide = [ADMIN, PM, EXEC].includes(user.role);
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: [
      ...section.items.filter((item) => item.roles.includes(user.role) && (!item.ownMetrics || wide || ownMetrics) && (!item.requirements || requirements)),
      ...(clientTickets && section.id === 'work' ? [CLIENT_TICKETS_ITEM] : []),
    ],
  })).filter((section) => section.items.length > 0);
  if (user.isPlatformSuperadmin) sections.push(PLATFORM_SECTION);
  return sections;
}

export function isNavItemActive(pathname, href) {
  return pathname === href || pathname.startsWith(href + '/');
}
