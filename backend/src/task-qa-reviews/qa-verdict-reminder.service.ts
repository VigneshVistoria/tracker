import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, IsNull, Not, Repository } from 'typeorm';
import { TaskQaReview } from './task-qa-review.entity';
import { ProjectTask } from '../tasks/project-task.entity';
import { Project } from '../projects/project.entity';
import { TenantsService } from '../tenants/tenants.service';
import { businessDaysBetween } from '../common/business-days';

export const QA_VERDICT_REMINDER_WORKING_DAYS = 2;
export const QA_WAITING_STATUSES = ['Feedback', 'Re-Feedback'];

// Which rounds are due a reminder: QA round still pending, task still
// waiting in QA, submitted on/after the project's switch-on time (no
// backfill), waited 2+ working days (Mon-Fri), not reminded yet. Pure.
export function roundsToRemind(
  rounds: Array<{ id: number; taskId: number; submittedAt: Date; reminderSentAt: Date | null }>,
  taskById: Map<number, { status: string; projectId: number }>,
  sinceByProject: Map<number, Date>,
  now: Date,
): Array<{ id: number; taskId: number; waited: number }> {
  const out: Array<{ id: number; taskId: number; waited: number }> = [];
  for (const r of rounds) {
    const task = taskById.get(r.taskId);
    if (!task || !QA_WAITING_STATUSES.includes(task.status) || r.reminderSentAt) continue;
    const since = sinceByProject.get(task.projectId);
    if (!since || new Date(r.submittedAt).getTime() < since.getTime()) continue;
    const waited = businessDaysBetween(new Date(r.submittedAt), now);
    if (waited >= QA_VERDICT_REMINDER_WORKING_DAYS) out.push({ id: r.id, taskId: r.taskId, waited });
  }
  return out;
}

// CC-016 (26-11-2026): hourly, on projects with qa_auto_verdict on, a task
// that has waited in QA for 2+ working days with no verdict reminds QA
// once (stamped on the round, guarded update). In-app only - the listener
// in UserNotificationListenersService picks the QA recipients.
@Injectable()
export class QaVerdictReminderService {
  private readonly logger = new Logger(QaVerdictReminderService.name);

  constructor(
    @InjectRepository(TaskQaReview) private reviewsRepository: Repository<TaskQaReview>,
    @InjectRepository(ProjectTask) private tasksRepository: Repository<ProjectTask>,
    @InjectRepository(Project) private projectsRepository: Repository<Project>,
    private tenantsService: TenantsService,
    private eventEmitter: EventEmitter2,
  ) {}

  @Cron('15 * * * *')
  async run() {
    for (const tenant of await this.tenantsService.findAll()) {
      try {
        const sent = await this.remindTenant(tenant.id, new Date());
        if (sent.length) this.logger.log(`QA verdict reminders for tenant #${tenant.id}: ${sent.length}`);
      } catch (err: any) {
        this.logger.error(`QA verdict reminders failed for tenant #${tenant.id}: ${err.message}`);
      }
    }
  }

  async remindTenant(tenantId: number, now: Date): Promise<number[]> {
    const projects = await this.projectsRepository.find({ where: { tenantId, qaAutoVerdictSince: Not(IsNull()) }, select: ['id', 'qaAutoVerdictSince'] });
    if (projects.length === 0) return [];
    const sinceByProject = new Map(projects.map((p) => [p.id, new Date(p.qaAutoVerdictSince!)]));
    const tasks = await this.tasksRepository.find({
      where: { tenantId, projectId: In([...sinceByProject.keys()]), status: In(QA_WAITING_STATUSES) },
      select: ['id', 'title', 'status', 'projectId', 'isDefect', 'createdByUserId'],
    });
    if (tasks.length === 0) return [];
    const rounds = await this.reviewsRepository.find({ where: { tenantId, reviewType: 'qa', status: 'pending', taskId: In(tasks.map((t) => t.id)) } });
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const sent: number[] = [];
    for (const due of roundsToRemind(rounds, taskById, sinceByProject, now)) {
      const upd = await this.reviewsRepository.update({ id: due.id, reminderSentAt: IsNull() }, { reminderSentAt: now });
      if (!upd.affected) continue;
      const task = taskById.get(due.taskId)!;
      this.eventEmitter.emit('task.qaVerdictReminder', {
        tenantId,
        taskId: task.id,
        title: task.title,
        waitingWorkingDays: due.waited,
        // A defect goes back to the QA who raised it.
        qaUserId: task.isDefect ? task.createdByUserId : null,
      });
      sent.push(task.id);
    }
    return sent;
  }
}
