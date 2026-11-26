import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
  Req,
  ForbiddenException,
  BadRequestException,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { TasksService, ROLES_ALLOWED_TO_LINK_BLOCKING_DEFECTS } from './tasks.service';
import { QaSummaryService, QaSummaryQuery } from './qa-summary.service';
import { CreateTaskDto } from './dto/create-task.dto';
import { CreateDefectTaskDto } from './dto/create-defect-task.dto';
import { ReassignEscalatedTaskDto } from './dto/reassign-escalated-task.dto';
import { ReassignTeamTaskDto } from './dto/reassign-team-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { AssignTaskDto } from './dto/assign-task.dto';
import { BulkAssignTasksDto } from './dto/bulk-assign-tasks.dto';
import { SetPeerReviewFlagDto } from './dto/set-peer-review-flag.dto';
import { SetActualHoursDto } from './dto/set-actual-hours.dto';
import { SetQaReviewDueDateDto } from './dto/set-qa-review-due-date.dto';
import { LinkBlockingDefectDto } from './dto/link-blocking-defect.dto';
import { BulkMarkJunkDto, JunkReasonDto } from './dto/mark-junk.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuditLogService, AuditActions } from '../audit/audit-log.service';
import { TeamTasksExportService } from './team-export/team-tasks-export.service';
import {
  buildExportRows,
  describeFilters,
  formatLongDateTime,
  MAX_EXPORT_ROWS,
  TeamExportQuery,
} from './team-export/team-tasks-export';
import { UsersService } from '../users/users.service';
import { UserRole, DEVELOPER_EQUIVALENT_ROLES } from '../users/user.entity';

// Developer/Designer/DevOps may create a task too, but only for
// themselves - see TasksService.applySelfCreateRules().
const ROLES_ALLOWED_TO_CREATE_TASKS: UserRole[] = [UserRole.PROGRAM_MANAGER, ...DEVELOPER_EQUIVALENT_ROLES];
const ROLES_LIMITED_TO_SELF_CREATED_TASKS: UserRole[] = DEVELOPER_EQUIVALENT_ROLES;
// Create Defect skips the Task Backlog entirely and assigns a Developer
// up front - QA only, matching who raises/owns a defect. Deliberately not
// Admin - Admin stays view-only across Tasks (MUTATE_ROLES comment in
// TasksService), same restriction as regular task creation above.
const ROLES_ALLOWED_TO_CREATE_DEFECTS: UserRole[] = [UserRole.QA];
// Viewing the Defect queue (My Defects) is wider than creating one - QA
// sees their own (TasksService.findDefectQueue() self-scopes them), Admin
// and Program Manager see every QA person's defects tenant-wide (same
// view-only leadership grant the rest of Tasks gives them elsewhere).
const ROLES_ALLOWED_TO_VIEW_DEFECT_QUEUE: UserRole[] = [UserRole.QA, UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
// Assigning (single or bulk) is a mutation, not a view - Program Manager
// only. Admin can still see the Backlog (ROLES_ALLOWED_TO_VIEW_BACKLOG
// below) but, like Executive, has view-only access to the Task workflow -
// it cannot create, assign, edit, or change the status of a task (the
// matching restriction lives in TasksService.canEdit()).
const ROLES_ALLOWED_TO_ASSIGN_TASKS: UserRole[] = [UserRole.PROGRAM_MANAGER];
const ROLES_ALLOWED_TO_VIEW_BACKLOG: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
// Escalation queue: same view/mutate split as Task Backlog above - Admin
// can view it, only Program Manager can act (reassign/close as Junk).
const ROLES_ALLOWED_TO_VIEW_ESCALATIONS: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
const ROLES_ALLOWED_TO_ACT_ON_ESCALATIONS: UserRole[] = [UserRole.PROGRAM_MANAGER];
const ROLES_ALLOWED_TO_VIEW_QA_QUEUE: UserRole[] = [UserRole.ADMIN, UserRole.EXECUTIVE, UserRole.PROGRAM_MANAGER, UserRole.QA];
// Peer Review queue is self-scoped to the reviewer (TasksService.
// findPeerReviewQueue()), so only Developer/Designer/DevOps - the only
// roles that can be picked as a reviewer - need to see it.
const ROLES_ALLOWED_TO_VIEW_PEER_REVIEW_QUEUE: UserRole[] = DEVELOPER_EQUIVALENT_ROLES;
// Narrow, explicit exception: Admin has view-only access to every other
// task field/endpoint (see TasksService.canEdit()'s MUTATE_ROLES comment),
// but the Peer Review checkbox is deliberately PM-or-Admin per the
// workflow spec. Scoped to exactly this one field via its own endpoint/
// DTO/service method (setPeerReviewFlag) rather than adding Admin to
// MUTATE_ROLES, so nothing else about Admin's task permissions changes.
const ROLES_ALLOWED_TO_SET_PEER_REVIEW_FLAG: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.ADMIN];
// Same "narrow exception via its own endpoint/DTO/service method" shape
// as ROLES_ALLOWED_TO_SET_PEER_REVIEW_FLAG above, for qaReviewDueDate -
// QA otherwise has no edit rights on a task it doesn't own/didn't raise
// as a defect, and Admin is view-only everywhere else on Tasks.
const ROLES_ALLOWED_TO_SET_QA_REVIEW_DUE_DATE: UserRole[] = [UserRole.QA, UserRole.PROGRAM_MANAGER, UserRole.ADMIN];
// Same "narrow exception via its own endpoint/DTO/service method" shape
// as ROLES_ALLOWED_TO_SET_PEER_REVIEW_FLAG above - Hold/Closed is a
// deliberate, confirmed carve-out of Admin's otherwise view-only access
// to Tasks (MUTATE_ROLES in TasksService), scoped to exactly these four
// endpoints (hold/release/close/reopen) and nothing else about Admin's
// task permissions.
const ROLES_ALLOWED_TO_SET_HOLD_CLOSED: UserRole[] = [UserRole.PROGRAM_MANAGER, UserRole.ADMIN];
// Team Tasks - view-only for Admin/Executive, same leadership-wide grant
// findAllForUser() gives them (TasksService.LEADERSHIP_ROLES); edit rights
// on any task opened from this screen still go through the general
// canEdit()/MUTATE_ROLES check on the task detail page, unchanged - this
// array only controls who can load the Team Tasks list itself.
// Junk (2026-10-09, confirmed with the user): marking and restoring are
// Program Manager only - the same rule as every other task change
// (MUTATE_ROLES) and as the earlier escalation-only Junk action. Admin
// can see the Junk list (same view-only split as Backlog/Interventions);
// Executive cannot.
const ROLES_ALLOWED_TO_MANAGE_JUNK: UserRole[] = [UserRole.PROGRAM_MANAGER];
const ROLES_ALLOWED_TO_VIEW_JUNK: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
const ROLES_ALLOWED_TO_VIEW_TEAM_TASKS: UserRole[] = [UserRole.ADMIN, UserRole.EXECUTIVE, UserRole.PROGRAM_MANAGER];
// Team Tasks export (2026-10-28, confirmed with the user): Program Manager
// and Admin only - Executive can view the page but not export, for now.
const ROLES_ALLOWED_TO_EXPORT_TEAM_TASKS: UserRole[] = [UserRole.ADMIN, UserRole.PROGRAM_MANAGER];
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

// Passed testing range on Team Tasks (2026-11-04).
function assertDateOnly(...dates: Array<string | undefined>) {
  for (const d of dates) {
    if (d && (!DATE_ONLY_RE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)))) {
      throw new BadRequestException('Passed dates must be YYYY-MM-DD.');
    }
  }
}

@Controller('tasks')
@UseGuards(JwtAuthGuard)
export class TasksController {
  constructor(
    private tasksService: TasksService,
    private usersService: UsersService,
    private qaSummaryService: QaSummaryService,
    private auditLogService: AuditLogService,
    private teamTasksExportService: TeamTasksExportService,
  ) {}

  @Get()
  async findAll(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.findAllForUser(currentUser, req.user.tenantId);
  }

  // Task Backlog - unassigned tasks. Declared before ':id' for the same
  // routing reason as issues/dependencies/received.
  @Get('backlog')
  async findBacklog(@Query('showHoldClosed') showHoldClosed: string | undefined, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_BACKLOG.includes(currentUser.role)) {
      throw new ForbiddenException('Only Admin and Program Manager can view the Task Backlog.');
    }
    return this.tasksService.findBacklog(req.user.tenantId, showHoldClosed === 'true');
  }

  // Junk list - declared before ':id' for the same routing reason as
  // 'backlog' above.
  @Get('junk')
  async findJunk(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_JUNK.includes(currentUser.role)) {
      throw new ForbiddenException('Only Admin and Program Manager can view the Junk list.');
    }
    return this.tasksService.findJunk(req.user.tenantId);
  }

  // QA Review queue - tasks with a QA review round pending by default, or
  // (via ?status=) already-decided tasks the queue's Approved/Rejected
  // stat cards filter into. Declared before ':id' for the same routing
  // reason as 'backlog'/'mine' above.
  //
  // ?include=defects (QA Review page + its sidebar badge only, 2026-10-13)
  // also returns defects waiting on a QA retest, scoped exactly like the
  // Defect queue below - so it's ignored for Executive, who can't see the
  // Defect queue either. Without it the response is unchanged, which keeps
  // the Dashboard's QA numbers as they were.
  @Get('qa-queue')
  async findQaQueue(@Query('status') status: string | undefined, @Query('include') include: string | undefined, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_QA_QUEUE.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA, Admin, Executive, or Program Manager can view the QA Review queue.');
    }
    const defectsFor = include === 'defects' && ROLES_ALLOWED_TO_VIEW_DEFECT_QUEUE.includes(currentUser.role) ? currentUser : undefined;
    return this.tasksService.findQaQueue(req.user.tenantId, status, defectsFor);
  }

  // QA Review summary tiles and their drill-down rows - read-only, see
  // QaSummaryService for the rules. Role checks live in the service
  // (QA forced to their own numbers). Declared before ':id' for the same
  // routing reason as 'qa-queue' above.
  @Get('qa-summary')
  async qaSummary(@Query() query: QaSummaryQuery, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.qaSummaryService.summary(query, currentUser, req.user.tenantId);
  }

  @Get('qa-summary/items')
  async qaSummaryItems(@Query('tile') tile: string | undefined, @Query() query: QaSummaryQuery, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.qaSummaryService.items(tile, query, currentUser, req.user.tenantId);
  }

  // Peer Review queue - tasks with a Peer Review round pending, assigned
  // to the current user as reviewer. Declared before ':id' for the same
  // routing reason as 'backlog'/'qa-queue'/'mine'.
  @Get('peer-review-queue')
  async findPeerReviewQueue(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_PEER_REVIEW_QUEUE.includes(currentUser.role)) {
      throw new ForbiddenException('Only Developers can view the Peer Review queue.');
    }
    return this.tasksService.findPeerReviewQueue(currentUser, req.user.tenantId);
  }

  // PM Escalation queue - tasks QA escalated instead of Approve/Reject.
  // Declared before ':id' for the same routing reason as 'backlog'/
  // 'qa-queue'/'peer-review-queue'/'defect-queue'/'mine'.
  @Get('escalations')
  async findEscalationQueue(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_ESCALATIONS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Admin and Program Manager can view the Escalation queue.');
    }
    return this.tasksService.findEscalationQueue(req.user.tenantId);
  }

  // Defect queue - defect tickets with a QA review round pending. Self-
  // scoped to the QA user who raised them for QA (unlike qa-queue above,
  // which is tenant-wide), tenant-wide for Admin/Program Manager (see
  // TasksService.findDefectQueue()). Declared before ':id' for the same
  // routing reason as 'backlog'/'qa-queue'/'peer-review-queue'/'mine'.
  @Get('defect-queue')
  async findDefectQueue(@Query('status') status: string | undefined, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_DEFECT_QUEUE.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA, Admin, or Program Manager can view the Defect queue.');
    }
    return this.tasksService.findDefectQueue(currentUser, req.user.tenantId, status);
  }

  // My Tasks - tasks assigned to the current user.
  @Get('mine')
  async findMine(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.findMine(currentUser, req.user.tenantId);
  }

  // Developer home "My work": Not started vs In progress, and the
  // Submitted sort date, for my open tasks (display only). Own tasks only.
  @Get('mine/assignee-activity')
  async myAssigneeActivity(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.myAssigneeActivity(currentUser, req.user.tenantId);
  }

  // Developer home "My work": the Work status line of each of my tasks
  // ("mywork_work_status" switch, see work-status.ts). Own tasks only;
  // { on: false } while the switch is OFF.
  @Get('mine/work-status')
  async myWorkStatus(@Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.myWorkStatus(currentUser, req.user.tenantId);
  }

  // Team Tasks - every team member's assigned tasks in one place.
  // Declared before ':id' for the same routing reason as 'backlog'/
  // 'qa-queue'/'peer-review-queue'/'mine' above.
  @Get('team')
  async findTeam(
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @Query('status') status: string | undefined,
    @Query('assigneeUserId') assigneeUserId: string | undefined,
    @Query('phaseId') phaseId: string | undefined,
    @Query('dependency') dependency: string | undefined,
    @Query('isDefect') isDefect: string | undefined,
    @Query('taskType') taskType: string | undefined,
    @Query('dueFrom') dueFrom: string | undefined,
    @Query('dueTo') dueTo: string | undefined,
    @Query('overdue') overdue: string | undefined,
    @Query('passedFrom') passedFrom: string | undefined,
    @Query('passedTo') passedTo: string | undefined,
    @Query('showCompleted') showCompleted: string | undefined,
    @Query('showHoldClosed') showHoldClosed: string | undefined,
    @Query('all') all: string | undefined,
    @Query('includeDependencies') includeDependencies: string | undefined,
    @Query('workStatus') workStatus: string | undefined,
    @Req() req: any,
  ) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_VIEW_TEAM_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Admin, Executive, or Program Manager can view Team Tasks.');
    }
    assertDateOnly(passedFrom, passedTo);
    return this.tasksService.findTeam(req.user.tenantId, {
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      status,
      assigneeUserId: assigneeUserId ? Number(assigneeUserId) : undefined,
      phaseId: phaseId ? Number(phaseId) : undefined,
      dependency,
      isDefect,
      taskType: taskType || undefined,
      dueFrom,
      dueTo,
      overdue: overdue === 'Yes' ? 'Yes' : undefined,
      passedFrom: passedFrom || undefined,
      passedTo: passedTo || undefined,
      showCompleted: showCompleted === 'true',
      showHoldClosed: showHoldClosed === 'true',
      all: all === 'true',
      includeDependencies: includeDependencies === 'true',
      workStatus: workStatus || undefined,
    });
  }

  // Team Tasks export (PDF / Excel) - the same filters GET /tasks/team
  // takes, but every matching row (findTeam's `all`), in the page's order
  // plus its column sort. Declared before ':id' for routing. Every export
  // is audit-logged (who, filters, row count).
  @Get('team/export')
  async exportTeam(
    @Query('format') format: string | undefined,
    @Query('status') status: string | undefined,
    @Query('assigneeUserId') assigneeUserId: string | undefined,
    @Query('phaseId') phaseId: string | undefined,
    @Query('dependency') dependency: string | undefined,
    @Query('isDefect') isDefect: string | undefined,
    @Query('taskType') taskType: string | undefined,
    @Query('dueFrom') dueFrom: string | undefined,
    @Query('dueTo') dueTo: string | undefined,
    @Query('overdue') overdue: string | undefined,
    @Query('passedFrom') passedFrom: string | undefined,
    @Query('passedTo') passedTo: string | undefined,
    @Query('showHoldClosed') showHoldClosed: string | undefined,
    @Query('includeDependencies') includeDependencies: string | undefined,
    @Query('sortKey') sortKey: string | undefined,
    @Query('sortDir') sortDir: string | undefined,
    @Req() req: any,
    @Res() res: Response,
  ) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_EXPORT_TEAM_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Admin or Program Manager can export Team Tasks.');
    }
    if (format !== 'pdf' && format !== 'xlsx') throw new BadRequestException('format must be pdf or xlsx.');
    for (const d of [dueFrom, dueTo]) {
      if (d && !DATE_ONLY_RE.test(d)) throw new BadRequestException('Due dates must be YYYY-MM-DD.');
    }
    assertDateOnly(passedFrom, passedTo);
    const positiveInt = (v: string | undefined) => {
      if (!v) return undefined;
      const n = Number(v);
      if (!Number.isInteger(n) || n <= 0) throw new BadRequestException('Invalid filter id.');
      return n;
    };
    const query: TeamExportQuery = {
      status: status || undefined,
      assigneeUserId: positiveInt(assigneeUserId),
      phaseId: positiveInt(phaseId),
      dependency: dependency || undefined,
      isDefect: isDefect || undefined,
      taskType: taskType || undefined,
      dueFrom: dueFrom || undefined,
      dueTo: dueTo || undefined,
      overdue: overdue === 'Yes' ? 'Yes' : undefined,
      passedFrom: passedFrom || undefined,
      passedTo: passedTo || undefined,
      showHoldClosed: showHoldClosed === 'true',
      includeDependencies: includeDependencies === 'true',
      sortKey: sortKey || undefined,
      sortDir: sortDir === 'desc' ? 'desc' : 'asc',
    };

    const tenantId = req.user.tenantId;
    const result = await this.tasksService.findTeam(tenantId, { ...query, all: true });
    if (result.total > MAX_EXPORT_ROWS) {
      throw new BadRequestException(`This export would have ${result.total} rows; the limit is ${MAX_EXPORT_ROWS}. Narrow the filters and try again.`);
    }
    const rows = buildExportRows(result, query);
    const filters = describeFilters(query, result);
    const now = new Date();
    const doc = {
      rows,
      filters,
      exportedBy: currentUser.fullName ? `${currentUser.fullName} (${currentUser.email})` : currentUser.email,
      exportedAt: formatLongDateTime(now),
    };
    const buffer = format === 'pdf' ? await this.teamTasksExportService.buildPdf(doc) : await this.teamTasksExportService.buildXlsx(doc);

    await this.auditLogService.record({
      tenantId,
      userId: currentUser.id,
      userEmail: currentUser.email,
      userRole: currentUser.role,
      action: AuditActions.TEAM_TASKS_EXPORTED,
      details: {
        format,
        rowCount: rows.length,
        filters: Object.fromEntries(filters),
        query,
      },
    });

    const stamp = now.toISOString().slice(0, 10);
    res.set({
      'Content-Type': format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="team-tasks-${stamp}.${format}"`,
    });
    res.send(buffer);
  }

  // Picker options for Link Blocking Defect - `kind=defects` (task page)
  // or `kind=tasks` (defect page). Declared before ':id' for routing.
  @Get('blocking-link-candidates')
  async findBlockingLinkCandidates(@Query('kind') kind: string, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_LINK_BLOCKING_DEFECTS.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA and Program Manager can link blocking defects.');
    }
    if (kind !== 'defects' && kind !== 'tasks') {
      throw new BadRequestException("kind must be 'defects' or 'tasks'.");
    }
    return this.tasksService.findBlockingLinkCandidates(kind, currentUser, req.user.tenantId);
  }

  @Get(':id')
  async findOne(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    const task = await this.tasksService.findOne(id, req.user.tenantId);
    if (!(await this.tasksService.canView(task, currentUser))) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    const withComputed = await this.tasksService.findOneWithComputed(id, req.user.tenantId);
    // Does a submit go to the PM first (PM review gate)? Lets the task page
    // word its submit form - same rule as TaskQaReviewsService.submit().
    return { ...withComputed, pmReviewGateOn: await this.tasksService.pmReviewGateOn(task) };
  }

  // Evidence QA attached at Create Defect time - same view gate as the
  // task itself.
  @Get(':id/defect-artifacts')
  async findDefectArtifacts(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    const task = await this.tasksService.findOne(id, req.user.tenantId);
    if (!(await this.tasksService.canView(task, currentUser))) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    return this.tasksService.findDefectArtifacts(id);
  }

  // Defects spun off this task via QA-rejection's "Create linked defect"
  // option - same view gate as the task itself and the Dependency Ticket
  // equivalent (TaskDependencyTicketsController.findForTask).
  @Get(':id/linked-defects')
  async findLinkedDefects(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    const task = await this.tasksService.findOne(id, req.user.tenantId);
    if (!(await this.tasksService.canView(task, currentUser))) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    return this.tasksService.findLinkedDefectsForTask(id, req.user.tenantId, this.tasksService.canSeeJunk(currentUser));
  }

  // Existing defects QA/PM linked as blocking this task - same view gate
  // as linked-defects above.
  @Get(':id/blocking-defects')
  async findBlockingDefects(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    const task = await this.tasksService.findOne(id, req.user.tenantId);
    if (!(await this.tasksService.canView(task, currentUser))) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    return this.tasksService.findBlockingDefectsForTask(id, req.user.tenantId, this.tasksService.canSeeJunk(currentUser));
  }

  // Reverse of the above, for a defect's own page ("Blocks Task #70").
  @Get(':id/blocked-tasks')
  async findBlockedTasks(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    const defect = await this.tasksService.findOne(id, req.user.tenantId);
    if (!(await this.tasksService.canView(defect, currentUser))) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    if (!defect.isDefect) {
      return [];
    }
    return this.tasksService.findTasksBlockedByDefect(defect, req.user.tenantId, this.tasksService.canSeeJunk(currentUser));
  }

  // Junk/restore history from the audit trail - for whoever can see Junk.
  @Get(':id/junk-history')
  async findJunkHistory(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!this.tasksService.canSeeJunk(currentUser)) {
      throw new ForbiddenException('You do not have access to this task.');
    }
    await this.tasksService.findOne(id, req.user.tenantId);
    return this.tasksService.findJunkHistory(id, req.user.tenantId);
  }

  @Post(':id/blocking-defects')
  async linkBlockingDefect(@Param('id', ParseIntPipe) id: number, @Body() dto: LinkBlockingDefectDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_LINK_BLOCKING_DEFECTS.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA and Program Manager can link blocking defects.');
    }
    return this.tasksService.linkBlockingDefect(id, dto.defectId, currentUser, req.user.tenantId);
  }

  @Delete(':id/blocking-defects/:defectId')
  async unlinkBlockingDefect(
    @Param('id', ParseIntPipe) id: number,
    @Param('defectId', ParseIntPipe) defectId: number,
    @Req() req: any,
  ) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_LINK_BLOCKING_DEFECTS.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA and Program Manager can unlink blocking defects.');
    }
    await this.tasksService.unlinkBlockingDefect(id, defectId, currentUser, req.user.tenantId);
    return { ok: true };
  }

  @Post()
  async create(@Body() dto: CreateTaskDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_CREATE_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager, Developer, Designer, and DevOps can create tasks.');
    }
    if (ROLES_LIMITED_TO_SELF_CREATED_TASKS.includes(currentUser.role)) {
      dto = TasksService.applySelfCreateRules(dto, currentUser);
    }
    return this.tasksService.create(dto, currentUser, req.user.tenantId);
  }

  // Create Defect - standalone, no Task Backlog step, assignee set at
  // creation time. Declared as its own path (not reusing POST /tasks)
  // since it takes a different DTO (assigneeUserId required).
  @Post('defects')
  async createDefect(@Body() dto: CreateDefectTaskDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_CREATE_DEFECTS.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA can create a defect ticket.');
    }
    return this.tasksService.createDefect(dto, currentUser, req.user.tenantId);
  }

  // Mark several tickets as Junk at once, one shared reason. Program
  // Manager only; all-or-nothing (TasksService.markJunk()).
  @Patch('bulk-junk')
  async bulkMarkJunk(@Body() dto: BulkMarkJunkDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_MANAGE_JUNK.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can mark tickets as Junk.');
    }
    return this.tasksService.markJunk(dto.taskIds, dto.reason, currentUser, req.user.tenantId);
  }

  // Bulk assign - declared before ':id' so 'bulk-assign' isn't swallowed by
  // the ':id' pattern below.
  @Patch('bulk-assign')
  async bulkAssign(@Body() dto: BulkAssignTasksDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_ASSIGN_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can assign tasks.');
    }
    return this.tasksService.bulkAssignTasks(dto.taskIds, dto.assigneeUserId, currentUser, req.user.tenantId);
  }

  @Patch(':id/assign')
  async assign(@Param('id', ParseIntPipe) id: number, @Body() dto: AssignTaskDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_ASSIGN_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can assign tasks.');
    }
    return this.tasksService.assignTask(id, dto.assigneeUserId, currentUser, req.user.tenantId);
  }

  // Team Tasks - PM edits the Assignee directly (pick a new one, or clear
  // it to send the task back to the Task Backlog). Program Manager only,
  // same gate as the assign/bulk-assign endpoints above - Admin stays
  // view-only across Tasks, same as everywhere else in this module.
  @Patch(':id/reassign')
  async reassignTeamTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReassignTeamTaskDto,
    @Req() req: any,
  ) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_ASSIGN_TASKS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can reassign tasks.');
    }
    return this.tasksService.reassignTeamTask(id, dto, currentUser, req.user.tenantId);
  }

  // PM Escalation queue, option (a) - reassign to any Developer, Program
  // Manager only (Admin stays view-only, same split as everywhere else in
  // Tasks).
  @Patch(':id/escalation-reassign')
  async reassignEscalatedTask(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReassignEscalatedTaskDto,
    @Req() req: any,
  ) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_ACT_ON_ESCALATIONS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can reassign an escalated task.');
    }
    return this.tasksService.reassignEscalatedTask(id, dto, currentUser, req.user.tenantId);
  }

  // PM Escalation queue, option (b) - close as Junk, Program Manager only.
  // Needs a reason, like every other way into Junk.
  @Patch(':id/escalation-junk')
  async closeAsJunk(@Param('id', ParseIntPipe) id: number, @Body() dto: JunkReasonDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_ACT_ON_ESCALATIONS.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can close an escalated task as Junk.');
    }
    return this.tasksService.closeAsJunk(id, dto.reason, currentUser, req.user.tenantId);
  }

  // Mark one ticket as Junk (any status) - Program Manager only.
  @Patch(':id/junk')
  async markJunk(@Param('id', ParseIntPipe) id: number, @Body() dto: JunkReasonDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_MANAGE_JUNK.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can mark a ticket as Junk.');
    }
    const [saved] = await this.tasksService.markJunk([id], dto.reason, currentUser, req.user.tenantId);
    return saved;
  }

  // Restore a Junk ticket to the status it had - Program Manager only.
  @Patch(':id/restore-junk')
  async restoreJunk(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_MANAGE_JUNK.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager can restore a Junk ticket.');
    }
    return this.tasksService.restoreJunk(id, currentUser, req.user.tenantId);
  }

  // Program Manager or Admin puts any task on Hold, from any current
  // status, no reason/comment required. Program Manager or Admin only -
  // see ROLES_ALLOWED_TO_SET_HOLD_CLOSED above.
  @Patch(':id/hold')
  async holdTask(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_HOLD_CLOSED.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager or Admin can put a task on Hold.');
    }
    return this.tasksService.holdTask(id, currentUser, req.user.tenantId);
  }

  // Releases a task from Hold, resuming it at whatever status it was in
  // beforehand (TasksService.releaseTask()). Same role gate as hold above.
  @Patch(':id/release')
  async releaseTask(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_HOLD_CLOSED.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager or Admin can release a task from Hold.');
    }
    return this.tasksService.releaseTask(id, currentUser, req.user.tenantId);
  }

  // Program Manager or Admin force-closes any task, from any current
  // status, regardless of resolution state - no reason/comment required.
  // Distinct from escalation-junk above (Program Manager only, and only
  // from Escalated). Same role gate as hold/release above.
  @Patch(':id/close')
  async closeTask(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_HOLD_CLOSED.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager or Admin can close a task.');
    }
    return this.tasksService.closeTask(id, currentUser, req.user.tenantId);
  }

  // Reopens a Closed task at the status it had before it was closed
  // (TasksService.reopenTask()). Same role gate as hold/release/close.
  @Patch(':id/reopen')
  async reopenTask(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_HOLD_CLOSED.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager or Admin can reopen a task.');
    }
    return this.tasksService.reopenTask(id, currentUser, req.user.tenantId);
  }

  // Dedicated endpoint for the Peer Review checkbox on an already-existing
  // task - Program Manager or Admin only (the one narrow exception to
  // Admin's view-only access to tasks). Kept separate from the general
  // PATCH ':id'/UpdateTaskDto below so that endpoint's PM-or-Assignee
  // gating is never affected by this feature.
  @Patch(':id/peer-review-flag')
  async setPeerReviewFlag(@Param('id', ParseIntPipe) id: number, @Body() dto: SetPeerReviewFlagDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_PEER_REVIEW_FLAG.includes(currentUser.role)) {
      throw new ForbiddenException('Only Program Manager or Admin can change the Peer Review setting.');
    }
    return this.tasksService.setPeerReviewFlag(id, dto.peerReviewEnabled, currentUser, req.user.tenantId);
  }

  // Dedicated endpoint for manually adjusting qaReviewDueDate after it was
  // auto-set on submission - QA, Program Manager, or Admin only. Kept
  // separate from the general PATCH ':id'/UpdateTaskDto below, same
  // reasoning as peer-review-flag above.
  @Patch(':id/qa-review-due-date')
  async setQaReviewDueDate(@Param('id', ParseIntPipe) id: number, @Body() dto: SetQaReviewDueDateDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    if (!ROLES_ALLOWED_TO_SET_QA_REVIEW_DUE_DATE.includes(currentUser.role)) {
      throw new ForbiddenException('Only QA, Program Manager, or Admin can change the QA Review Due Date.');
    }
    return this.tasksService.setQaReviewDueDate(id, dto.qaReviewDueDate, currentUser, req.user.tenantId);
  }

  // One-time Actual hours on a Closed task or a dependency task at Pass -
  // Assignee once,
  // Program Manager any time (rules in TasksService.setActualHours()).
  @Patch(':id/actual-hours')
  async setActualHours(@Param('id', ParseIntPipe) id: number, @Body() dto: SetActualHoursDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.setActualHours(id, dto.actualHours, currentUser, req.user.tenantId);
  }

  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTaskDto, @Req() req: any) {
    const currentUser = await this.usersService.findById(req.user.sub);
    return this.tasksService.update(id, dto, currentUser, req.user.tenantId);
  }
}
