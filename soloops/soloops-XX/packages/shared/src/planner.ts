import { z } from 'zod';
import { IsoDate, IsoDateTime, Paging, Uuid, pageOf } from './common.js';

/** Left accent border colour per activity category (DESIGN.md section 5.4). */
export const PlannerCategory = z.enum([
  'job_hunt',
  'client_delivery',
  'interview_prep',
  'admin_tax',
]);
export type PlannerCategory = z.infer<typeof PlannerCategory>;

export const BlockStatus = z.enum(['planned', 'in_progress', 'done', 'skipped']);

/** A time-blocked calendar item on the Planner screen. */
export const TimeBlock = z.object({
  id: Uuid,
  title: z.string().min(1).max(200),
  category: PlannerCategory,
  status: BlockStatus,
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  /** Minutes, derived from the range; sent for convenience. */
  durationMinutes: z.number().int().min(0),
  /** Billable blocks roll up into the invoice draft helper. */
  billable: z.boolean(),
  /** Optional links out to the opportunity or client this block serves. */
  jobId: Uuid.nullable(),
  clientId: Uuid.nullable(),
  note: z.string().max(1000).nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type TimeBlock = z.infer<typeof TimeBlock>;

export const TimeBlockCreate = TimeBlock.omit({
  id: true,
  durationMinutes: true,
  createdAt: true,
  updatedAt: true,
}).partial({ status: true, billable: true, jobId: true, clientId: true, note: true });
export type TimeBlockCreate = z.infer<typeof TimeBlockCreate>;

export const TimeBlockUpdate = TimeBlockCreate.partial();
export type TimeBlockUpdate = z.infer<typeof TimeBlockUpdate>;

/** Backlog item in the Planner quick section. */
export const Task = z.object({
  id: Uuid,
  title: z.string().min(1).max(300),
  category: PlannerCategory,
  done: z.boolean(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  dueOn: IsoDate.nullable(),
  jobId: Uuid.nullable(),
  estimateMinutes: z.number().int().min(0).nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Task = z.infer<typeof Task>;

export const TaskCreate = Task.omit({ id: true, createdAt: true, updatedAt: true }).partial({
  done: true,
  priority: true,
  dueOn: true,
  jobId: true,
  estimateMinutes: true,
  category: true,
});
export type TaskCreate = z.infer<typeof TaskCreate>;

export const TaskUpdate = TaskCreate.partial();
export type TaskUpdate = z.infer<typeof TaskUpdate>;

export const TaskList = pageOf(Task);
export type TaskList = z.infer<typeof TaskList>;

/** Pomodoro / billable timer session behind the Planner widget. */
export const TimerSession = z.object({
  id: Uuid,
  mode: z.enum(['pomodoro', 'billable', 'break']),
  category: PlannerCategory.nullable(),
  jobId: Uuid.nullable(),
  clientId: Uuid.nullable(),
  timeBlockId: Uuid.nullable(),
  startedAt: IsoDateTime,
  /** null while the session is still running. */
  stoppedAt: IsoDateTime.nullable(),
  /** Accumulated seconds excluding paused time. */
  elapsedSeconds: z.number().int().min(0),
  pausedAt: IsoDateTime.nullable(),
  targetSeconds: z.number().int().min(60).nullable(),
  note: z.string().max(500).nullable(),
});
export type TimerSession = z.infer<typeof TimerSession>;

export const TimerStart = z.object({
  mode: z.enum(['pomodoro', 'billable', 'break']).default('billable'),
  category: PlannerCategory.optional(),
  jobId: Uuid.optional(),
  clientId: Uuid.optional(),
  timeBlockId: Uuid.optional(),
  targetSeconds: z.number().int().min(60).max(60 * 60 * 8).optional(),
  note: z.string().max(500).optional(),
});
export type TimerStart = z.infer<typeof TimerStart>;

export const TimerAction = z.object({ action: z.enum(['pause', 'resume', 'stop']) });

export const PlannerQuery = Paging.extend({
  /** Inclusive day range. Defaults to today when both are omitted. */
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  category: PlannerCategory.optional(),
  view: z.enum(['day', 'week', 'agenda']).default('day'),
});
export type PlannerQuery = z.infer<typeof PlannerQuery>;

/** GET /api/planner - everything the Planner screen renders in one payload. */
export const PlannerDay = z.object({
  date: IsoDate,
  blocks: z.array(TimeBlock),
  tasks: z.array(Task),
  activeTimer: TimerSession.nullable(),
  totals: z.object({
    plannedMinutes: z.number().int(),
    billableMinutes: z.number().int(),
    trackedMinutes: z.number().int(),
    byCategory: z.array(
      z.object({ category: PlannerCategory, minutes: z.number().int() }),
    ),
  }),
});
export type PlannerDay = z.infer<typeof PlannerDay>;

export const PlannerResponse = z.object({
  view: z.enum(['day', 'week', 'agenda']),
  from: IsoDate,
  to: IsoDate,
  days: z.array(PlannerDay),
});
export type PlannerResponse = z.infer<typeof PlannerResponse>;
