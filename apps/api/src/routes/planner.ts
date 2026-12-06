import { Router } from 'express';
import { z } from 'zod';
import {
  PlannerQuery,
  TaskCreate,
  TaskUpdate,
  TimeBlockCreate,
  TimeBlockUpdate,
  TimerAction,
  TimerStart,
  Uuid,
  type PlannerCategory,
  type PlannerResponse,
  type Task,
  type TimeBlock,
  type TimerSession,
} from '@soloops/shared';
import { query, withTransaction } from '../db/pool.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';

export const plannerRouter = Router();

const IdParam = z.object({ id: Uuid });

const BLOCK_SELECT = `
  id, title, category, status, starts_at AS "startsAt", ends_at AS "endsAt",
  EXTRACT(EPOCH FROM (ends_at - starts_at))::int / 60 AS "durationMinutes",
  billable, job_id AS "jobId", client_id AS "clientId", note,
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

const TASK_SELECT = `
  id, title, category, done, priority, due_on AS "dueOn", job_id AS "jobId",
  estimate_minutes AS "estimateMinutes",
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

const TIMER_SELECT = `
  id, mode, category, job_id AS "jobId", client_id AS "clientId",
  time_block_id AS "timeBlockId", started_at AS "startedAt",
  stopped_at AS "stoppedAt", paused_at AS "pausedAt",
  elapsed_seconds AS "elapsedSeconds", target_seconds AS "targetSeconds", note
`;

/**
 * Seconds a session has actually run, including the span since it was last
 * resumed. elapsed_seconds is only banked on pause/stop, so a running timer
 * needs the live tail added.
 */
function liveElapsed(session: TimerSession): number {
  if (session.stoppedAt || session.pausedAt) return session.elapsedSeconds;
  const since = (Date.now() - new Date(session.startedAt).getTime()) / 1000;
  // startedAt is the start of the current run, reset on each resume.
  return session.elapsedSeconds + Math.max(0, Math.floor(since));
}

async function activeTimer(userId: string): Promise<TimerSession | null> {
  const { rows } = await query<TimerSession>(
    `SELECT ${TIMER_SELECT} FROM timer_sessions
      WHERE user_id = $1 AND stopped_at IS NULL LIMIT 1`,
    [userId],
  );
  const session = rows[0];
  return session ? { ...session, elapsedSeconds: liveElapsed(session) } : null;
}

/**
 * GET /api/planner
 *
 * Returns the whole Planner screen in one payload: blocks, backlog tasks, the
 * running timer and per-category totals. Day view defaults to today.
 */
plannerRouter.get(
  '/',
  validate({ query: PlannerQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, PlannerQuery);

    const today = new Date().toISOString().slice(0, 10);
    const from = q.from ?? today;
    const to = q.to ?? (q.view === 'week' ? undefined : from);
    // A week view without an explicit end spans six days forward.
    const end = to ?? new Date(Date.parse(`${from}T00:00:00Z`) + 6 * 864e5).toISOString().slice(0, 10);
    if (Date.parse(end) < Date.parse(from)) throw badRequest('`to` is before `from`');

    const params: unknown[] = [req.userId, from, end];
    const categoryFilter = q.category ? ` AND category = $${params.push(q.category)}` : '';

    const [blocks, tasks, timer, zone] = await Promise.all([
      query<TimeBlock>(
        `SELECT ${BLOCK_SELECT} FROM time_blocks
          WHERE user_id = $1
            AND starts_at >= $2::date
            AND starts_at < ($3::date + interval '1 day')
            ${categoryFilter}
          ORDER BY starts_at`,
        params,
      ),
      // Backlog is not date-bounded: an undated task still belongs on the list.
      query<Task>(
        `SELECT ${TASK_SELECT} FROM tasks
          WHERE user_id = $1
            AND (done = FALSE OR updated_at >= $2::date)
            ${q.category ? ' AND category = $3' : ''}
          ORDER BY done, priority DESC, due_on NULLS LAST
          LIMIT 100`,
        q.category ? [req.userId, from, q.category] : [req.userId, from],
      ),
      activeTimer(req.userId),
      query<{ timezone: string }>('SELECT timezone FROM users WHERE id = $1', [req.userId]),
    ]);

    /**
     * Which calendar day a block belongs to, in the user's own timezone.
     *
     * Two bugs met here. `starts_at` is TIMESTAMPTZ, so node-postgres hands
     * back a Date, and the previous `b.startsAt.slice(0, 10)` threw
     * "slice is not a function" -- this endpoint returned 500 for any user
     * with a single time block, which is every real user. And slicing the
     * UTC ISO string would have bucketed by UTC: a 02:00 block in Asia/Kolkata
     * is 20:30 UTC the day before, so it would have appeared on the wrong day.
     * 'en-CA' formats as YYYY-MM-DD, which is what the day keys are.
     */
    const timezone = zone.rows[0]?.timezone ?? 'UTC';
    const dayFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const localDayOf = (value: string | Date): string => dayFormatter.format(new Date(value));

    // Group blocks by calendar day so the client renders without regrouping.
    const dayKeys: string[] = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 864e5) {
      dayKeys.push(new Date(t).toISOString().slice(0, 10));
    }

    const payload: PlannerResponse = {
      view: q.view,
      from,
      to: end,
      days: dayKeys.map((date) => {
        const dayBlocks = blocks.rows.filter((b) => localDayOf(b.startsAt) === date);
        const byCategory = new Map<PlannerCategory, number>();
        for (const b of dayBlocks) {
          byCategory.set(b.category, (byCategory.get(b.category) ?? 0) + b.durationMinutes);
        }
        return {
          date,
          blocks: dayBlocks,
          // The backlog is the same list on every day in the range.
          tasks: tasks.rows,
          activeTimer: timer,
          totals: {
            plannedMinutes: dayBlocks.reduce((n, b) => n + b.durationMinutes, 0),
            billableMinutes: dayBlocks
              .filter((b) => b.billable)
              .reduce((n, b) => n + b.durationMinutes, 0),
            trackedMinutes: dayBlocks
              .filter((b) => b.status === 'done')
              .reduce((n, b) => n + b.durationMinutes, 0),
            byCategory: [...byCategory].map(([category, minutes]) => ({ category, minutes })),
          },
        };
      }),
    };

    res.json(payload);
  }),
);

// POST /api/planner/blocks
plannerRouter.post(
  '/blocks',
  validate({ body: TimeBlockCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, TimeBlockCreate);
    if (Date.parse(b.endsAt) <= Date.parse(b.startsAt)) {
      throw badRequest('endsAt must be after startsAt');
    }
    const { rows } = await query<TimeBlock>(
      `INSERT INTO time_blocks
         (user_id, title, category, status, starts_at, ends_at, billable, job_id, client_id, note)
       VALUES ($1,$2,$3::planner_category,COALESCE($4::block_status,'planned'),$5,$6,
               COALESCE($7,FALSE),$8,$9,$10)
       RETURNING ${BLOCK_SELECT}`,
      [
        req.userId,
        b.title,
        b.category,
        b.status ?? null,
        b.startsAt,
        b.endsAt,
        b.billable ?? null,
        b.jobId ?? null,
        b.clientId ?? null,
        b.note ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

// PATCH /api/planner/blocks/:id
plannerRouter.patch(
  '/blocks/:id',
  validate({ params: IdParam, body: TimeBlockUpdate }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, TimeBlockUpdate) as Record<string, unknown>;
    const columns: Record<string, string> = {
      title: 'title',
      category: 'category',
      status: 'status',
      startsAt: 'starts_at',
      endsAt: 'ends_at',
      billable: 'billable',
      jobId: 'job_id',
      clientId: 'client_id',
      note: 'note',
    };
    const sets: string[] = [];
    const params: unknown[] = [id, req.userId];
    for (const [field, column] of Object.entries(columns)) {
      if (field in b) sets.push(`${column} = $${params.push(b[field] ?? null)}`);
    }
    if (sets.length === 0) throw badRequest('no fields to update');

    const { rows } = await query<TimeBlock>(
      `UPDATE time_blocks SET ${sets.join(', ')}
        WHERE id = $1 AND user_id = $2 RETURNING ${BLOCK_SELECT}`,
      params,
    );
    const row = rows[0];
    if (!row) throw notFound('time block');
    res.json(row);
  }),
);

// DELETE /api/planner/blocks/:id
plannerRouter.delete(
  '/blocks/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rowCount } = await query(
      'DELETE FROM time_blocks WHERE id = $1 AND user_id = $2',
      [id, req.userId],
    );
    if (!rowCount) throw notFound('time block');
    res.status(204).end();
  }),
);

// POST /api/planner/tasks
plannerRouter.post(
  '/tasks',
  validate({ body: TaskCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, TaskCreate);
    const { rows } = await query<Task>(
      `INSERT INTO tasks (user_id, title, category, done, priority, due_on, job_id, estimate_minutes)
       VALUES ($1,$2,COALESCE($3::planner_category,'job_hunt'),COALESCE($4,FALSE),
               COALESCE($5::task_priority,'normal'),$6,$7,$8)
       RETURNING ${TASK_SELECT}`,
      [
        req.userId,
        b.title,
        b.category ?? null,
        b.done ?? null,
        b.priority ?? null,
        b.dueOn ?? null,
        b.jobId ?? null,
        b.estimateMinutes ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

// PATCH /api/planner/tasks/:id
plannerRouter.patch(
  '/tasks/:id',
  validate({ params: IdParam, body: TaskUpdate }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, TaskUpdate) as Record<string, unknown>;
    const columns: Record<string, string> = {
      title: 'title',
      category: 'category',
      done: 'done',
      priority: 'priority',
      dueOn: 'due_on',
      jobId: 'job_id',
      estimateMinutes: 'estimate_minutes',
    };
    const sets: string[] = [];
    const params: unknown[] = [id, req.userId];
    for (const [field, column] of Object.entries(columns)) {
      if (field in b) sets.push(`${column} = $${params.push(b[field] ?? null)}`);
    }
    if (sets.length === 0) throw badRequest('no fields to update');

    const { rows } = await query<Task>(
      `UPDATE tasks SET ${sets.join(', ')}
        WHERE id = $1 AND user_id = $2 RETURNING ${TASK_SELECT}`,
      params,
    );
    const row = rows[0];
    if (!row) throw notFound('task');
    res.json(row);
  }),
);

// DELETE /api/planner/tasks/:id
plannerRouter.delete(
  '/tasks/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rowCount } = await query('DELETE FROM tasks WHERE id = $1 AND user_id = $2', [
      id,
      req.userId,
    ]);
    if (!rowCount) throw notFound('task');
    res.status(204).end();
  }),
);

// GET /api/planner/timer - the running session, if any.
plannerRouter.get(
  '/timer',
  asyncRoute(async (req, res) => {
    res.json(await activeTimer(req.userId));
  }),
);

/**
 * POST /api/planner/timer - start a session.
 * A partial unique index enforces one running timer per user; starting a
 * second one is a 409 rather than a silent overwrite.
 */
plannerRouter.post(
  '/timer',
  validate({ body: TimerStart }),
  asyncRoute(async (req, res) => {
    const b = body(req, TimerStart);
    const existing = await activeTimer(req.userId);
    if (existing) throw conflict('a timer is already running; stop it first');

    const { rows } = await query<TimerSession>(
      `INSERT INTO timer_sessions
         (user_id, mode, category, job_id, client_id, time_block_id, target_seconds, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING ${TIMER_SELECT}`,
      [
        req.userId,
        b.mode,
        b.category ?? null,
        b.jobId ?? null,
        b.clientId ?? null,
        b.timeBlockId ?? null,
        b.targetSeconds ?? null,
        b.note ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

/**
 * POST /api/planner/timer/:id/action - pause, resume or stop.
 *
 * Pausing banks the elapsed run into elapsed_seconds; resuming resets
 * started_at so the live tail is measured from the resume point.
 */
plannerRouter.post(
  '/timer/:id/action',
  validate({ params: IdParam, body: TimerAction }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { action } = body(req, TimerAction);

    const updated = await withTransaction(async (client) => {
      const { rows } = await client.query<TimerSession>(
        `SELECT ${TIMER_SELECT} FROM timer_sessions
          WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [id, req.userId],
      );
      const session = rows[0];
      if (!session) throw notFound('timer session');
      if (session.stoppedAt) throw conflict('session is already stopped');

      switch (action) {
        case 'pause': {
          if (session.pausedAt) throw conflict('session is already paused');
          const { rows: out } = await client.query<TimerSession>(
            `UPDATE timer_sessions
                SET paused_at = now(),
                    elapsed_seconds = elapsed_seconds
                      + GREATEST(0, EXTRACT(EPOCH FROM (now() - started_at))::int)
              WHERE id = $1 RETURNING ${TIMER_SELECT}`,
            [id],
          );
          return out[0];
        }
        case 'resume': {
          if (!session.pausedAt) throw conflict('session is not paused');
          const { rows: out } = await client.query<TimerSession>(
            `UPDATE timer_sessions SET paused_at = NULL, started_at = now()
              WHERE id = $1 RETURNING ${TIMER_SELECT}`,
            [id],
          );
          return out[0];
        }
        case 'stop': {
          const { rows: out } = await client.query<TimerSession>(
            `UPDATE timer_sessions
                SET stopped_at = now(),
                    paused_at = NULL,
                    elapsed_seconds = elapsed_seconds + CASE
                      WHEN paused_at IS NULL
                        THEN GREATEST(0, EXTRACT(EPOCH FROM (now() - started_at))::int)
                      ELSE 0 END
              WHERE id = $1 RETURNING ${TIMER_SELECT}`,
            [id],
          );
          const stopped = out[0];
          // A billable session marks its block done so the invoice helper
          // can pick it up without a second step.
          if (stopped?.timeBlockId && stopped.mode === 'billable') {
            await client.query(
              `UPDATE time_blocks SET status = 'done' WHERE id = $1 AND user_id = $2`,
              [stopped.timeBlockId, req.userId],
            );
          }
          return stopped;
        }
      }
    });

    res.json(updated);
  }),
);
