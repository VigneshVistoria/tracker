# Metric dictionary - Weekly figures (CC-009 Part A)

Read-only survey, 26-11-2026. Everything below comes from the code on branch `ui-redesign` (live build) and the live database settings read on 26-11-2026 at 15:40 EAT. Nothing was changed.

## How Weekly figures works (all 22 metrics)

- **Page:** `/performance-tracking/weekly-figures`. Programme Manager only (`WeeklyFiguresService.assertPm`, 403 for everyone else). Every view, person view and export is audit-logged (`performance_weekly_figures_viewed`, `_person_viewed`, `_exported`).
- **Code:** `backend/src/performance-tracking/scorecard/weekly-figures.service.ts` calls `TrackingMetricsService.computeWeek()`, which runs the same pure function as the nightly job, `computeTrackingMetrics()` in `backend/src/performance-tracking/metrics/tracking-metrics.ts`. The window is 7 days, not 28. The figures are computed live when the page opens and nothing is stored. C6 comes from `MeetingAttendanceService.c6ByUser()`.
- **Window:** one completed week, Monday 00:00 to Sunday 24:00 EAT (`Africa/Addis_Ababa`), from 02-11-2026. It never starts before the project's go-live (`projects.performanceTrackingSince`: LMS #6 = 02-11-2026 09:49 EAT).
- **Projects:** only the PM's own projects that have tracking switched on. Today that is **LMS (#6) only**. Insurance (#2) has been OFF since 03-11-2026.
- **People:** Developer, Designer and DevOps who are project members or task assignees. QA, test accounts (`@vistoria-test.invalid`) and the smoke-test account are left out.
- **Tasks:** `project_tasks` of the project. Dependency tasks (`dependencyTicketId`) and design-handover tasks (`designHandoverId`) are left out, and so are tasks now in **Junk**.
- **Minimum sample:** `performance_metric_settings.minSample`. The table has no row on prod, so the default **5** applies. Below 5 items a cell shows "fewer than 5 items". C3 needs only 1. C6 uses `meetingMinSample` = **4**.
- **Scores:** Weekly figures shows **raw values only, with no scores**. Scores exist only on the Scorecard (`scorecard/scoring.ts`), and only after the Baseline: `baselineDays` = 28, so LMS starts scoring around 30-11-2026 09:50 EAT.

### Score bands (the answer to question 3, for every metric)

- **The scale is 1-5, not 0-5.** `bandScore()` never returns 0.
- **There are only two band lists for all metrics. Nothing is set per metric:**
  - `performance_tracking_settings.percentBands` = **[95, 85, 70, 50]** (live). For percent metrics, a value at or above 95 scores 5, at or above 85 scores 4, at or above 70 scores 3, at or above 50 scores 2, and anything lower scores 1. For Q3, where lower is better, the bands apply to 100 minus the value.
  - `performance_tracking_settings.breachBands` = **[0, 1, 2, 3]** (live). For counts, working days and rates where lower is better, a value of 0 or less scores 5, 1 or less scores 4, 2 or less scores 3, 3 or less scores 2, and anything higher scores 1.
  - `score` metrics (Q5, L5) are already 1-5 and are only rounded.
- **Who can edit:** Admin and Programme Manager, at **Admin -> Performance Tracking Settings** (`/admin/performance-tracking-settings`, `PATCH /performance-tracking/settings`). Each save is audit-logged as `performance_tracking_settings_updated` (last save 24-11-2026 20:38 EAT by user #1). A change applies to every metric that shares the list.
- **Never scored:** O5, L1 and L2 (`UNSCORED_METRICS`). C6 is not scored either while `meetingCountInScores` = OFF (live). C6 settings are Admin-only, at `/admin/meeting-attendance`.
- **Overrides:** a Technical Director override replaces one metric's score. It is limited to `overrideUserIds` = [3], needs a reason and is audit-logged. This is an override, not a band edit. C6 cannot be overridden.

Below, "Bands" means the shared list that applies to that metric.

### Shared settings referenced below (live values)

| Setting (table.column) | Live value | Used by |
|---|---|---|
| performance_metric_settings.dueDateWorkingDays | 1 (no row, default) | D2 |
| performance_metric_settings.excludedStatuses | Junk, Hold (default) | D2, D4 (Non-Compliance engine) |
| performance_metric_settings.alreadyDatedCountsOnTime | true (default) | D2, but only for assignments before go-live |
| performance_metric_settings.othersSettingDateCountsOnTime | true (default) | D2, but only for assignments before go-live |
| performance_metric_settings.minSample | 5 (default) | all |
| performance_tracking_settings.earlyWarningWorkingDays | 2 | D3 |
| performance_tracking_settings.dateMovesFlagCount | 2 | D4 (detail only) |
| performance_tracking_settings.notReadyDeclaredDependencyExempt | true | Q1 |
| performance_tracking_settings.reopenWindowDays | 30 | Q3 |
| performance_tracking_settings.requestSources | owned_dependency, marked_request | C1 |
| performance_tracking_settings.responseTargetWorkingHours | 4 | C1 |
| performance_tracking_settings.weeklyReportDeadlineDay / Time | 4 (Thursday) / **15:30** EAT | C3 |
| performance_tracking_settings.statusFreshWorkingDays | 2 | C5 |
| performance_tracking_settings.meetingAttendanceEnabled / ProjectIds | **ON / [6] LMS** | C6 |
| meetingLateMinutes / meetingMinStayPercent / meetingMinSample | **2** / 50 / 4 | C6 |
| performance_tracking_settings.blockerLagClockStart | dependency_overdue_or_blocker | O1 |
| performance_tracking_settings.chasesPerTasks | 10 | O3 |
| performance_tracking_settings.escalationsPerRounds | 10 | O4 |
| person_work_calendars, person_leave, country_holidays | per person (default EAT 07:30-15:30, Saturday and Sunday off) | D2, D3, C1, C2, C3, C5, O1, O2 |
| performance_holidays | 0 rows | all working-day maths |

## The 22 metrics

Abbreviations: **QA round** = a row in `task_qa_reviews`. **Commitment events** = `task_commitment_events` rows, written automatically from the audit log when someone assigns a task or sets or changes a Due date. **Captured** counts are LMS #6 since go-live, 02-11-2026 09:49 EAT, to 26-11-2026.

| Code | 1. Definition | 2. How it's measured (formula, counts, exclusions, window, tables/columns, settings) | 3. Bands today / editable? | 4. Automated or Manual | 5. Data captured today vs missing |
|---|---|---|---|---|---|
| **D1** On-time delivery (%) | Share of the person's QA Passes this week that they submitted to QA on or before the Due date in force at submission. | `onTime / passes`. Each QA round with `reviewType='qa'` and `status='approved'` and `reviewedAt` in the week is charged to `submittedByUserId`. It is on time if the submission day (EAT) is on or before the Due date in force at `submittedAt`. That date comes from the last `due_set/due_changed/due_committed` commitment event before submission, or else `project_tasks.dueDate`. QA queue time is not charged. No Due date counts as late. **Excluded:** tasks with an external blocker flag (`task_flags.kind='blocker' AND external`) set before submission. Tables: `task_qa_reviews`, `task_commitment_events`, `task_flags`. | Percent bands 95/85/70/50, min 5. Admin and PM can edit (shared). | Automated computation. **Depends on QA clicking Pass in QA Review.** | **Missing:** no QA verdict recorded on LMS since 19-10-2026. All 109 QA rounds are still `pending`. Since go-live, tasks reached Pass by a plain status change 24 times: 15 with no actor (likely GitHub automation), 7 by developer accounts and 2 by designer accounts. None went through a QA decision. So D1 is n/a every week. |
| **D2** Commitment coverage (%) | Share of the person's assignments this week where they set their own Due date by the end of the next working day. | `(on_time + already_dated) / counted`. Items come from the Non-Compliance engine (`computePerformanceMetrics` "Due date set on time", see the D2 section) and are filtered to `assignedAt` within the week. A date set by the assignee is re-judged against their own calendar. **Excluded:** tasks in Junk or Hold, dependency and design tasks, clocks stopped by reassignment before the deadline, deadlines not yet passed, dated tasks with no Due date history, and **any assignment whose deadline day falls after the week's Sunday** (see the finding below). Tables: `task_commitment_events`, `project_tasks`, `projects.performanceTrackingSince`. Settings: `dueDateWorkingDays`, `excludedStatuses`, person calendars. | Percent bands 95/85/70/50, min 5. Admin and PM can edit (shared). The rule settings are at `/admin/performance-metrics-settings` (Admin and PM). | **Automated.** Depends on the developer setting or confirming a Due date in the task. | **Captured:** 154 commitment events. Assignment and date events are recorded for every task. **Missing:** nothing structural. The weekly window drops Friday, Saturday and Sunday assignments (8 so far, see the D2 section). |
| **D3** Early-warning rate (%) | Of the person's slipped tasks, the share where they raised a risk flag at least 2 working days before the date. | `warned / slipped`. Slipped means a D1 late delivery, or a later Due date change the assignee started (D4) in the week. Warned means a `task_flags` row with `kind='risk'` and `setByAssignee` and `assigneeUserId`=person, where the working days from `setAt` to `committedDueDateAtSet` (or the due date) are at least `earlyWarningWorkingDays` (2). Tables: `task_flags`, plus D1 and D4 inputs. | Percent bands, min 5. Admin and PM can edit. | Automated computation. **Depends on the developer raising a Risk flag** (manual). | **Captured:** 3 risk flags. **Missing:** most slips can't be seen because D1 has no QA Passes. Only D4 later changes feed it. |
| **D4** Re-commits (count) | Number of Due date changes the person started this week. | Count of `due_changed` items charged to the person, with `at` in the week. An approved `due_date_change_requests` row counts for its requester. PM or Admin direct changes are never charged. Clearing a date is not a change, and the first setting is not a change. Sample = the person's tasks with a committed date open in the 28-day report window. Details: later/earlier, tasks moved at least `dateMovesFlagCount` (2) times, and slippage working days from D1. Tables: `task_commitment_events`, `due_date_change_requests`. | Breach bands 0/1/2/3 (count), min 5. Admin and PM can edit. | **Automated.** | **Captured:** fully, from the audit log. |
| **Q1** First-time QA acceptance (%) | Share of the person's tasks whose first QA verdict this week was Pass. | For each task, its first QA round with a verdict (`approved`, `rejected` or `not_ready`), with `reviewedAt` in the week, charged to `submittedByUserId`. A `not_ready` with `dependencyExempt` is skipped when `notReadyDeclaredDependencyExempt`=true. Table: `task_qa_reviews`. | Percent bands, min 5. Admin and PM can edit. | Automated computation. **Depends on QA giving a verdict in QA Review.** | **Missing:** 0 QA verdicts since 19-10-2026 (see D1). |
| **Q2** First-pass test rate (%) | Like Q1, but "Not ready" is never counted as a test. | The first `approved` or `rejected` QA round per task, `reviewedAt` in the week. `task_qa_reviews`. | Percent bands, min 5. Admin and PM can edit. | Automated. **Depends on QA verdicts.** | **Missing:** as Q1. |
| **Q3** Reopen rate (%) | Reopens after Pass charged to the person, per QA Pass of theirs this week. | `reopens / passes`. Reopens are `task_reopens` rows with `chargedUserId`=person and `reopenedAt` in the week, within `reopenWindowDays` (30) of `passedAt`. Passes are D1's QA Passes, before the external-blocker exclusion. Tables: `task_reopens`, `task_qa_reviews`. | Percent bands applied to 100 minus the value. A value of 5% or less scores 5, 15% or less scores 4, 30% or less scores 3, 50% or less scores 2. Min 5. Admin and PM can edit. | Automated computation. **Depends on a PM or Admin using "Reopen after Pass" with a reason, and on QA Passes.** | **Missing:** 0 reopens and 0 QA Passes. The denominator is always 0. |
| **C1** Response time to requests (%) | Share of requests to the person answered within 4 of their working hours. | `answered within target / counted`. Sources (`requestSources`): (a) `task_requests` with `source='request'` and `requestedOfUserId`=person, and `requestedAt` in the week; (b) `task_dependency_tickets` the person owns but did not create, with `createdAt` in the week, answered at the earlier of the `task_requests` dependency response or `resolvedAt`. Time is counted in working minutes on the person's own calendar (`person_work_calendars`, leave, holidays). Unanswered items count only once they are past the target. Detail: median working hours. | Percent bands, min 5. Admin and PM can edit. `responseTargetWorkingHours` is on the same settings page. | Automated timing. **Depends on someone using "Ask" on a task (marked request) or raising a dependency ticket.** | **Captured:** 36 dependency tickets, 1 dependency response. **Missing:** 0 marked requests. C1 does not read Teams chats, calls or email. |
| **C2** Dependency wait caused (working days) | Working days other people's tasks sat blocked this week on something this person owns. | Sum over tasks of the distinct working days (on the waiting assignee's calendar) in the week on which either (a) an internal blocker flag (`task_flags.kind='blocker' AND NOT external AND blockingOwnerUserId`=person) was open, or (b) a `task_dependency_tickets` row owned by the person was overdue (`overdueAt` to `resolvedAt`). A day counts once per task. The person's own tasks never count, and external owners are never charged. Sample = items. | Breach bands 0/1/2/3 (raw count of days), min 5. Admin and PM can edit. | Automated. **Depends on blocker flags naming an owner, and on dependency tickets having a due date.** | **Captured:** 1 internal blocker flag with an owner, and 36 dependency tickets, all with `overdueAt` set. |
| **C3** Weekly report on time (%) | Share of the person's weekly-report deadlines (Thursday 15:30 EAT) met. | `on time / weeks`. A week counts if its deadline passed inside the window. Weeks are skipped if the deadline fell on the person's own leave, holiday or day off. Weeks 02-11 and 09-11-2026 are hard-coded as skipped (`C3_SKIPPED_WEEKS`). A report not submitted counts as late. Table: `weekly_status_reports` (`submittedAt`, `deadlineAt`). Settings: `weeklyReportDeadlineDay`=4, `weeklyReportDeadlineTime`=15:30. This is a person-level metric and is not per project. | Percent bands, **min 1**. Admin and PM can edit. | Automated check. **Depends on the person submitting "My weekly report"** (manual). | **Captured:** 3 reports since 02-11: Emmanuel #61 for weeks 16-11 and 23-11, Wasay #51 for week 23-11. Everyone else is "missing" (late). |
| **C4** Handover accepted (%) | Of the handovers the person gave that were decided this week, the share accepted. | `accepted / (accepted + rejected)`. Rows in `task_handovers` with `kind='owner'`, `fromUserId`=person and `decidedAt` in the week. Cancelled handovers are left out. | Percent bands, min 5. Admin and PM can edit. | Automated. **Depends on people using the Handover form, and on the receiver accepting or rejecting it.** | **Missing:** 0 decided handovers since go-live. |
| **C5** Status freshness (%) | Share of (task x working day) where the person's active task had been updated within 2 working days. | For each day in the week that is a working day for the holder, each task in Development, Failed or PM Feedback held by the person at the end of that day is one sample. It is fresh if the latest of these is within `statusFreshWorkingDays` (2) working days: a status change by them, a move into an active status, a progress note by them (`task_progress_notes`), or the time it was assigned to them. Tables: `task_status_events`, `task_progress_notes`, `task_commitment_events`. | Percent bands, min 5. Admin and PM can edit. | **Automated.** | **Captured:** 134 status events and 22 progress notes. Status events start at go-live, so earlier history is not used. |
| **C6** Meeting attendance (%) | Share of the person's tracked stand-ups this week attended on time. | `on_time / non-excused meetings`. `meeting_attendance` joined to `meeting_occurrences` (`status='imported'`, `startAt` in the week). Late means joined more than `meetingLateMinutes` (**2**) after the start. Short means stayed under `meetingMinStayPercent` (50%). Absent means did not join. Late, short and absent all count as not on time. Excused meetings are left out. Only for projects in `meetingAttendanceProjectIds` (LMS). | Not scored (`meetingCountInScores` = OFF). If switched on, it would use the percent bands. Min 4. **The C6 settings are Admin only** (`/admin/meeting-attendance`). | **Automated.** A Microsoft Graph import runs nightly at 01:30 EAT, and Admin or PM can press "Import now". Excusing an absence is manual (PM, with a reason, audited). | **Captured:** 15 meetings imported and 150 attendance rows. 0 excused. |
| **O1** Blocker raise lag (median working days) | How long after a dependency went overdue the person raised a blocker flag. | Median over items. The clock starts at `blockerLagClockStart`=`dependency_overdue_or_blocker`: the `task_dependency_tickets.overdueAt` of tickets on tasks the person held at that time, with `overdueAt` in the week. The clock stops at the first blocker flag the assignee set after the ticket was created, or else at `resolvedAt`, or else now. A blocker raised without a ticket counts as 0 days. Tables: `task_dependency_tickets`, `task_flags`. | Breach bands 0/1/2/3 (days), min 5. Admin and PM can edit. | Automated. **Depends on dependency tickets having due dates and on developers raising Blocker flags.** | **Captured:** 36 overdue tickets and 1 blocker flag. Most lags run to resolution or now, because blockers are rarely raised. |
| **O2** Blocked-task ageing (average working days) | Average age of blocker flags on the person's tasks that were open at some point this week. | Over `task_flags` rows with `kind='blocker'`, `assigneeUserId`=person, open during the week: the working days from `setAt` to `clearedAt` (or the end of the day). | Breach bands 0/1/2/3 (days), min 5. Admin and PM can edit. | Automated. **Depends on Blocker flags being raised and cleared** (manual). | **Captured:** 1 blocker flag since go-live. Almost always n/a. |
| **O3** Chase only (rate per 10 tasks due) | How many times others had to chase the person, per 10 of their tasks due this week. | `chases / tasks due x chasesPerTasks (10)`. Counts `task_chases` rows with `assigneeUserId`=person and `createdAt` in the week. Tasks due means tasks **currently** assigned to the person with `dueDate` in the week. Tables: `task_chases`, `project_tasks`. | Breach bands 0/1/2/3 (rate), min 5. Admin and PM can edit. | Automated count. **Depends on someone pressing "Chase" on the task** (`chaseRoles`). | **Missing:** 0 chases. C1 and O3 do not read follow-ups in Teams chat or calls. |
| **O4** Avoidable escalations (rate per 10 QA rounds) | QA escalations to the PM with an avoidable reason, per 10 of the person's decided QA rounds. | `avoidable escalated / decided QA rounds x escalationsPerRounds (10)`. Uses `task_qa_reviews` with `reviewType='qa'` and `submittedByUserId`=person, `reviewedAt` in the week, and `status` in approved, rejected, not_ready or escalated. Avoidable is `escalationAvoidable=true`, from the reason QA picks (`escalationReasons`, 3 of the 7 are avoidable). | Breach bands 0/1/2/3, min 5. Admin and PM can edit. The reasons list is on the same page. | Automated. **Depends on QA decisions and on QA picking an escalation reason.** | **Missing:** 0 QA decisions since 19-10-2026, so this is always n/a. |
| **O5** Self-initiated improvements (count) | Improvements the person created that a PM accepted this week. | Count of `project_tasks` with `createdByUserId`=person, `taskType='improvement'`, `improvementDecision='accepted'` and `improvementDecidedAt` in the week. | **Not scored** (UNSCORED_METRICS). | Automated count. **Depends on the developer logging an Improvement task and the PM deciding on it.** | **Missing:** 0 improvements decided. |
| **L1** Requirement traceability (%) | Share of the person's Feature tasks first submitted this week that carry a requirement ID. | `with requirementId / features`. Counts the first non-withdrawn QA or Peer round per task with `submittedAt` in the week. The task must have `taskType='feature'`, must not be a defect, and needs a non-blank `project_tasks.requirementId`. | **Not scored** since 12-11-2026 (the field is optional). | Automated check. **Depends on the task being typed "Feature" and the requirement ID being filled in.** | **Captured:** 71 of 317 LMS tasks are typed, and 11 of 17 Feature tasks have an ID. Untyped tasks are invisible to L1. |
| **L2** Client impact statement (%) | Share of the person's Feature and Improvement tasks first submitted this week with a client-impact statement of 20 or more characters. | As L1, for `taskType` in feature or improvement, using `trim(clientImpact)` of at least 20 characters (`CLIENT_IMPACT_MIN`). | **Not scored** since 12-11-2026. | Automated check. **Depends on task typing and on the field being filled in.** | Partly captured, same typing gap as L1. |

## D2 Commitment coverage - in detail

### Rule

**Every time a task is assigned to someone, that person must set their own Due date by the end of the next working day.** "Within N working days" uses `performance_metric_settings.dueDateWorkingDays`. There is no settings row on prod, so the default **N = 1** applies. Editable by Admin and PM at `/admin/performance-metrics-settings` (audited).

- **Deadline:** `commitmentDeadline()` in `backend/src/performance-metrics/working-days.ts`. Take the assignment day in EAT, add N working days, and the deadline is 00:00 the day after that.
  - Working days skip the weekend (`weekendDays`, default Saturday and Sunday) and `performance_holidays` (0 rows).
  - Examples: assigned Monday means "by the end of Tuesday". Assigned Friday means "by the end of Monday".
- **Tracked projects** (`projects.performanceTrackingSince` set; the assignment was on or after go-live). Only the assignee's **own** commitment counts:
  - their first own date, or
  - a Confirm of a proposed date (`due_committed`), or
  - their own replacement date.
- **Outcomes** (`OnTimeOutcome`):
  - `on_time`: set before the deadline.
  - `late`: set after it.
  - `not_confirmed`: someone else proposed a date before the deadline and the assignee never confirmed it.
  - `not_set`: no date at all.
  - `already_dated` and `set_by_other` apply only to assignments **before** go-live, through `alreadyDatedCountsOnTime` and `othersSettingDateCountsOnTime`, both true.
- **Covered** means `on_time` or `already_dated`. **D2 = covered / counted x 100.**
- **Reassignment** starts a new clock for the new assignee. A clock stopped by reassigning the task before its deadline is not counted.
- **Personal calendar (B4):** for `on_time` and `late` items, the deadline is recomputed on the assignee's own calendar: their weekend, country holidays and leave, from `person_work_calendars`, `person_leave` and `country_holidays`. `tracking-metrics.ts` lines 663-677.

### Backend setup

| Piece | Where |
|---|---|
| Event capture | `AuditLogService` turns each `task_created`, `task_assigned`, `task_reassigned`, `task_updated` and `task_due_date_committed` audit entry into a `task_commitment_events` row: `kind` is assigned, unassigned, due_set, due_changed, due_cleared or due_committed, with `assigneeUserId`, `actorUserId`, `occurredAt`, `newDueDate`, `source` (live or reconstructed) and `auditLogId`. The rules are in `performance-metrics/commitment-events.ts`. Older history was backfilled by `migrations/2026-10-performance-metrics-backfill.sql`. |
| Rule engine | `computePerformanceMetrics()` in `performance-metrics/performance-metrics.compute.ts`, section "1. Date set on time". It is the same engine as the Non-Compliance Report. It loads the project's `project_tasks` (status not in `excludedStatuses` = Junk or Hold; dependency and design-handover tasks left out). It counts an item when its **deadline day** falls in the report window: `windowDays` = 28, ending on the snapshot or Sunday date. |
| Metric layer | `computeTrackingMetrics()` D2 block, `metrics/tracking-metrics.ts` lines 663-677. It keeps items whose **`assignedAt`** falls in the metric window: 28 days for the nightly run, 7 days (Monday to Sunday) for Weekly figures. Then it applies the personal-calendar re-judge. Evidence comes from `details.missed` and `details.countedTaskIds`. |
| Nightly job | `TrackingMetricsService.nightly()`, `@Cron('0 2 * * *', Africa/Addis_Ababa)`. Each night at 02:00 EAT it computes the day that just ended for every tracked project, over a rolling 28-day window. It writes `performance_metric_snapshots` with `metric='D2'`, numerator, denominator, sample, `enoughData`, `phase` baseline or scoring, and `details`. Runs are logged in `performance_metric_runs`, protected by advisory lock 774411. Admin can trigger "Recalculate now". |
| Weekly figures | `TrackingMetricsService.computeWeek()`. It runs the same functions live for one Monday-to-Sunday week and stores nothing. |
| Settings | `performance_metric_settings`: `dueDateWorkingDays`, `weekendDays`, `timeZone`, `windowDays`, `minSample`, `excludedStatuses`, `alreadyDatedCountsOnTime`, `othersSettingDateCountsOnTime`. Plus `performance_holidays` and the per-person calendars. |
| Scoring | Percent bands 95/85/70/50 and minimum sample 5, on the Scorecard only, after the Baseline. |

### Exact percentages per developer per week, LMS (#6)

**How these numbers were produced:** a read-only script ran the backend's own compiled `computePerformanceMetrics()` and `commitmentDeadline()` against prod data, inside a `BEGIN READ ONLY` transaction that was rolled back. It used the same inputs and filters as `computeWeek()`. Run at 26-11-2026 15:40 EAT.

- **Weeks covered:** the three completed weeks since 02-11-2026. The week of 23-11 is not complete yet.
- **People:** only people with D2 items are listed. Everyone listed is an LMS member.
- **Insurance:** tracking OFF, so there are no figures.
- **Times:** EAT, 24h.

#### Week 02-11-2026 to 08-11-2026

| Developer | Role | D2 | Covered / counted | Excluded assignments |
|---|---|---|---|---|
| Bhavani (#9) | developer | 0% | 0 / 2 | 0 |
| Salman (#10) | developer | 100% | 1 / 1 | 1 |
| Talha (#11) | developer | 100% | 2 / 2 | 0 |
| Wasay (#51) | designer | 55.56% | 5 / 9 | 0 |

Counted:

| Developer | Task | Assigned (EAT) | Due date needed by end of | Due date set (EAT) | Outcome |
|---|---|---|---|---|---|
| Bhavani | #167 | 03-11-2026 10:47 | 04-11-2026 | 06-11-2026 09:53 | Late |
| Bhavani | #257 | 03-11-2026 11:03 | 04-11-2026 | 06-11-2026 09:54 | Late |
| Salman | #256 | 03-11-2026 08:47 | 04-11-2026 | 03-11-2026 08:55 | On time |
| Talha | #258 | 05-11-2026 09:43 | 06-11-2026 | 05-11-2026 09:44 | On time |
| Talha | #259 | 05-11-2026 10:08 | 06-11-2026 | 06-11-2026 09:30 | On time |
| Wasay | #260 | 05-11-2026 10:48 | 06-11-2026 | 10-11-2026 15:03 | Late |
| Wasay | #261 | 05-11-2026 10:48 | 06-11-2026 | 10-11-2026 15:02 | Late |
| Wasay | #262 | 05-11-2026 10:48 | 06-11-2026 | 10-11-2026 20:11 | Late |
| Wasay | #263 | 05-11-2026 10:48 | 06-11-2026 | 10-11-2026 15:02 | Late |
| Wasay | #264 | 05-11-2026 11:01 | 06-11-2026 | 05-11-2026 11:05 | On time |
| Wasay | #265 | 05-11-2026 11:01 | 06-11-2026 | 05-11-2026 11:06 | On time |
| Wasay | #266 | 05-11-2026 11:01 | 06-11-2026 | 05-11-2026 11:06 | On time |
| Wasay | #267 | 05-11-2026 11:01 | 06-11-2026 | 05-11-2026 11:06 | On time |
| Wasay | #268 | 05-11-2026 11:01 | 06-11-2026 | 05-11-2026 11:09 | On time |

Excluded (assigned this week, not counted in any week):

| Developer | Task | Assigned (EAT) | Due date needed by end of | Why excluded |
|---|---|---|---|---|
| Salman | #273 | 06-11-2026 12:00 | 09-11-2026 | Deadline day is after this week's Sunday |

#### Week 09-11-2026 to 15-11-2026

| Developer | Role | D2 | Covered / counted | Excluded assignments |
|---|---|---|---|---|
| Abdirazak (#12) | developer | n/a | 0 / 0 | 1 |
| Emmanuel (#61) | developer | 100% | 4 / 4 | 0 |
| Salman (#10) | developer | 100% | 1 / 1 | 0 |
| Talha (#11) | developer | 100% | 1 / 1 | 1 |
| Wasay (#51) | designer | 100% | 1 / 1 | 5 |

Counted:

| Developer | Task | Assigned (EAT) | Due date needed by end of | Due date set (EAT) | Outcome |
|---|---|---|---|---|---|
| Emmanuel | #275 | 09-11-2026 19:19 | 10-11-2026 | 09-11-2026 19:20 | On time |
| Emmanuel | #276 | 09-11-2026 19:21 | 10-11-2026 | 09-11-2026 19:26 | On time |
| Emmanuel | #277 | 09-11-2026 19:22 | 10-11-2026 | 09-11-2026 19:25 | On time |
| Emmanuel | #278 | 09-11-2026 19:22 | 10-11-2026 | 09-11-2026 19:26 | On time |
| Salman | #274 | 09-11-2026 13:20 | 10-11-2026 | 10-11-2026 12:05 | On time |
| Talha | #279 | 10-11-2026 08:14 | 11-11-2026 | 10-11-2026 08:14 | On time |
| Wasay | #281 | 10-11-2026 14:50 | 11-11-2026 | 10-11-2026 16:13 | On time |

Excluded (assigned this week, not counted in any week):

| Developer | Task | Assigned (EAT) | Due date needed by end of | Why excluded |
|---|---|---|---|---|
| Talha | #301 | 13-11-2026 10:05 | 16-11-2026 | Deadline day is after this week's Sunday |
| Abdirazak | #300 | 13-11-2026 05:00 | 16-11-2026 | Deadline day is after this week's Sunday |
| Wasay | #302 | 13-11-2026 14:00 | 16-11-2026 | Deadline day is after this week's Sunday |
| Wasay | #303 | 13-11-2026 14:00 | 16-11-2026 | Deadline day is after this week's Sunday |
| Wasay | #304 | 13-11-2026 14:00 | 16-11-2026 | Deadline day is after this week's Sunday |
| Wasay | #305 | 13-11-2026 14:00 | 16-11-2026 | Deadline day is after this week's Sunday |
| Wasay | #306 | 13-11-2026 14:00 | 16-11-2026 | Deadline day is after this week's Sunday |

#### Week 16-11-2026 to 22-11-2026

| Developer | Role | D2 | Covered / counted | Excluded assignments |
|---|---|---|---|---|
| Abdirazak (#12) | developer | 100% | 2 / 2 | 0 |
| Bhavani (#9) | developer | 85.71% | 6 / 7 | 0 |
| Emmanuel (#61) | developer | 100% | 6 / 6 | 0 |
| Salman (#10) | developer | 100% | 5 / 5 | 0 |
| Talha (#11) | developer | 100% | 9 / 9 | 0 |

Counted:

| Developer | Task | Assigned (EAT) | Due date needed by end of | Due date set (EAT) | Outcome |
|---|---|---|---|---|---|
| Abdirazak | #310 | 16-11-2026 03:19 | 17-11-2026 | 16-11-2026 03:20 | On time |
| Abdirazak | #311 | 16-11-2026 03:24 | 17-11-2026 | 16-11-2026 03:25 | On time |
| Bhavani | #320 | 16-11-2026 10:03 | 17-11-2026 | 18-11-2026 17:42 | Late |
| Bhavani | #335 | 18-11-2026 17:10 | 19-11-2026 | 18-11-2026 18:09 | On time |
| Bhavani | #336 | 18-11-2026 17:12 | 19-11-2026 | 18-11-2026 18:12 | On time |
| Bhavani | #337 | 18-11-2026 17:17 | 19-11-2026 | 18-11-2026 18:13 | On time |
| Bhavani | #338 | 18-11-2026 17:18 | 19-11-2026 | 18-11-2026 18:13 | On time |
| Bhavani | #339 | 18-11-2026 17:22 | 19-11-2026 | 18-11-2026 18:14 | On time |
| Bhavani | #340 | 18-11-2026 17:27 | 19-11-2026 | 18-11-2026 18:15 | On time |
| Emmanuel | #329 | 18-11-2026 00:19 | 19-11-2026 | 18-11-2026 00:24 | On time |
| Emmanuel | #330 | 18-11-2026 00:19 | 19-11-2026 | 18-11-2026 00:24 | On time |
| Emmanuel | #331 | 18-11-2026 00:20 | 19-11-2026 | 18-11-2026 00:25 | On time |
| Emmanuel | #332 | 18-11-2026 00:20 | 19-11-2026 | 18-11-2026 00:25 | On time |
| Emmanuel | #333 | 18-11-2026 00:21 | 19-11-2026 | 18-11-2026 00:25 | On time |
| Emmanuel | #334 | 18-11-2026 00:21 | 19-11-2026 | 18-11-2026 00:25 | On time |
| Salman | #314 | 16-11-2026 09:52 | 17-11-2026 | 16-11-2026 09:56 | On time |
| Salman | #315 | 16-11-2026 09:53 | 17-11-2026 | 16-11-2026 09:58 | On time |
| Salman | #316 | 16-11-2026 09:53 | 17-11-2026 | 16-11-2026 10:00 | On time |
| Salman | #317 | 16-11-2026 09:54 | 17-11-2026 | 16-11-2026 10:00 | On time |
| Salman | #323 | 16-11-2026 12:40 | 17-11-2026 | 16-11-2026 12:41 | On time |
| Talha | #312 | 16-11-2026 09:33 | 17-11-2026 | 16-11-2026 09:35 | On time |
| Talha | #313 | 16-11-2026 09:35 | 17-11-2026 | 16-11-2026 09:38 | On time |
| Talha | #321 | 16-11-2026 10:03 | 17-11-2026 | 16-11-2026 10:09 | On time |
| Talha | #322 | 16-11-2026 10:04 | 17-11-2026 | 16-11-2026 10:09 | On time |
| Talha | #324 | 17-11-2026 08:37 | 18-11-2026 | 18-11-2026 10:01 | On time |
| Talha | #325 | 17-11-2026 08:38 | 18-11-2026 | 18-11-2026 10:02 | On time |
| Talha | #326 | 17-11-2026 08:39 | 18-11-2026 | 18-11-2026 10:03 | On time |
| Talha | #327 | 17-11-2026 08:39 | 18-11-2026 | 18-11-2026 10:04 | On time |
| Talha | #328 | 17-11-2026 08:40 | 18-11-2026 | 18-11-2026 10:04 | On time |

Excluded: none.

### D2 findings

1. **Weekly figures loses every assignment made on Friday, Saturday or Sunday.**
   - **Cause:** the engine counts an item only if its deadline day is on or before the window's Sunday. The weekly layer then keeps only items whose assignment time falls inside that same week. A Friday assignment has its deadline on Monday, so it fails the first test this week and the second test next week.
   - **Size so far:** 8 assignments (#273, #300-#306). All 8 dates were set on time.
   - **Effect on the figures:**
     - Abdirazak, week 09-11: shows n/a, should be 100% (1/1).
     - Wasay, week 09-11: shows 100% (1/1), should be 100% (6/6).
     - Talha, week 09-11: should be 2/2.
     - Salman, week 02-11: should be 2/2.
   - The nightly 28-day snapshot is not affected; those items are counted there.
   - Not fixed (Part A is read-only).
2. **Small samples.** Every weekly D2 value so far is below the minimum of 5 items except Wasay in week 02-11 (9), and Salman, Talha, Emmanuel and Bhavani in week 16-11. The rest show "fewer than 5 items".
3. **Low scores come from late dates, not missing ones.** No `not_set` or `not_confirmed` outcomes appear in these weeks. The low values are dates set 2-5 days late: Bhavani's #167 and #257, Wasay's #260-#263.

## Cross-cutting gaps (what a metric page would have to show as "missing")

1. **QA decisions.** No QA verdict has been recorded on LMS since 19-10-2026. There are 109 pending QA rounds, and tasks reach Pass by a plain status change. This leaves D1, Q1, Q2, Q3 and O4 with no data, and D3 and the D4 slippage detail with only part of their data.
2. **Optional manual signals are barely used** (since go-live):

   | Signal | Count | Metrics affected |
   |---|---|---|
   | Risk flags | 3 | D3 |
   | Blocker flags | 1 | C2, O1, O2 |
   | Marked requests ("Ask") | 0 | C1 |
   | Chases | 0 | O3 |
   | Handovers | 0 | C4 |
   | Improvements | 0 | O5 |
   | Weekly reports | 3 | C3 |
   | Tasks with a type | 71 of 317 | L1, L2 |

3. **Teams chat follow-ups are not captured anywhere.**
   - No metric reads Teams messages.
   - C6 reads Teams *meeting attendance* only, through Graph.
   - C1 and O3 count only in-app requests and chases.
4. **The scale is 1-5, not 0-5.** All metrics share the two band lists. Per-metric bands do not exist yet; Part B's "edit link" would need either per-metric band columns (a migration) or a link to the shared list.
5. **C6 live settings differ from the original defaults.** It is ON for LMS, and late is now **2** minutes (the default was 5).

## Not in Weekly figures

These exist in the nightly engine and on the Scorecard but are not shown on Weekly figures: **Q4, Q5, P1-P4, L3-L5**. Scope was the 22 Weekly-figures codes, so they are not covered here.
