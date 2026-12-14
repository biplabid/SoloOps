import { Router } from 'express';
import { z } from 'zod';
import {
  JOB_FUNNEL_ORDER,
  JobCreate,
  JobListQuery,
  JobStageChange,
  JobUpdate,
  Uuid,
  type Job,
  type JobFunnel,
} from '@soloops/shared';
import { query, withTransaction } from '../db/pool.ts';
import { notFound } from '../lib/errors.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';

export const jobsRouter = Router();

const IdParam = z.object({ id: Uuid });

/** Columns selected everywhere, aliased straight into the Job shape. */
const SELECT = `
  id, company, role, stage, engagement_type AS "engagementType", source,
  location, remote, remote_region AS "remoteRegion",
  rate_minor, rate_currency, rate_max_minor AS "rateMaxMinor",
  rate_period AS "ratePeriod", cv_version_tag AS "cvVersionTag",
  expected_value_usd_minor AS "expectedValueUsdMinor", probability,
  ats_score AS "atsScore", jd_url AS "jdUrl", jd_text AS "jdText",
  contact_name AS "contactName", contact_email AS "contactEmail",
  next_action_at AS "nextActionAt", next_action_note AS "nextActionNote",
  applied_at AS "appliedAt", tags,
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

type JobRow = Omit<Job, 'rate'> & { rate_minor: number | null; rate_currency: string | null };

/** Collapses the two rate columns into the Money object the contract declares. */
function toJob(row: JobRow): Job {
  const { rate_minor, rate_currency, ...rest } = row;
  return {
    ...rest,
    rate:
      rate_minor !== null && rate_currency !== null
        ? { minor: rate_minor, currency: rate_currency as Job['rate'] extends null ? never : 'USD' }
        : null,
  } as Job;
}

const SORTS = {
  updated_desc: 'updated_at DESC',
  created_desc: 'created_at DESC',
  value_desc: 'expected_value_usd_minor DESC NULLS LAST',
  probability_desc: 'probability DESC',
} as const;

// GET /api/jobs
jobsRouter.get(
  '/',
  validate({ query: JobListQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, JobListQuery);

    const where: string[] = ['user_id = $1'];
    const params: unknown[] = [req.userId];

    if (q.stage) where.push(`stage = $${params.push(q.stage)}`);
    if (q.source) where.push(`source = $${params.push(q.source)}`);
    if (q.remote !== undefined) where.push(`remote = $${params.push(q.remote)}`);
    if (q.region) where.push(`remote_region = $${params.push(q.region)}::remote_region`);
    // A job with no rate is excluded once a floor is set: an unknown rate is
    // not evidence of clearing the bar. The ceiling compares against the
    // bottom of the range, so a $80-$120 job still matches a $100 ceiling.
    if (q.rateMinMinor !== undefined) {
      where.push(`COALESCE(rate_max_minor, rate_minor) >= $${params.push(q.rateMinMinor)}`);
    }
    if (q.rateMaxMinor !== undefined) {
      where.push(`rate_minor <= $${params.push(q.rateMaxMinor)}`);
    }
    if (q.q) {
      // Trigram index on (company || ' ' || role) backs this.
      where.push(`(company || ' ' || role) ILIKE $${params.push(`%${q.q}%`)}`);
    }
    const clause = where.join(' AND ');

    const [items, count] = await Promise.all([
      query<JobRow>(
        `SELECT ${SELECT} FROM jobs WHERE ${clause}
         ORDER BY ${SORTS[q.sort]}
         LIMIT $${params.push(q.limit)} OFFSET $${params.push(q.offset)}`,
        params,
      ),
      query<{ total: number }>(
        `SELECT count(*)::bigint AS total FROM jobs WHERE ${clause}`,
        params.slice(0, params.length - 2),
      ),
    ]);

    res.json({
      items: items.rows.map(toJob),
      total: count.rows[0]?.total ?? 0,
      limit: q.limit,
      offset: q.offset,
    });
  }),
);

/**
 * GET /api/jobs/funnel
 *
 * Declared before /:id so "funnel" is not parsed as a job id.
 * Weighted value multiplies each opportunity by its close probability, which
 * is what the Command Center "Revenue Projection" tab plots.
 */
jobsRouter.get(
  '/funnel',
  asyncRoute(async (req, res) => {
    const { rows } = await query<{
      stage: Job['stage'];
      count: number;
      value: number;
      weighted: number;
    }>(
      `SELECT stage,
              count(*)::bigint                                              AS count,
              COALESCE(sum(expected_value_usd_minor), 0)::bigint            AS value,
              COALESCE(sum(expected_value_usd_minor * probability / 100), 0)::bigint AS weighted
         FROM jobs
        WHERE user_id = $1
        GROUP BY stage`,
      [req.userId],
    );

    const byStage = new Map(rows.map((r) => [r.stage, r]));
    const stages = JOB_FUNNEL_ORDER.map((stage) => {
      const r = byStage.get(stage);
      return {
        stage,
        count: r?.count ?? 0,
        valueUsdMinor: r?.value ?? 0,
        weightedValueUsdMinor: r?.weighted ?? 0,
      };
    });

    const { rows: extra } = await query<{ total: number; added: number }>(
      `SELECT count(*)::bigint AS total,
              count(*) FILTER (WHERE created_at >= now() - interval '7 days')::bigint AS added
         FROM jobs WHERE user_id = $1`,
      [req.userId],
    );

    // Conversion is measured against applications, not against sourced leads:
    // a lead nobody applied to says nothing about interview performance.
    const applied = stages
      .filter((s) => s.stage !== 'sourced')
      .reduce((n, s) => n + s.count, 0);
    const reachedInterview = stages
      .filter((s) => ['interviewing', 'offer', 'contracted'].includes(s.stage))
      .reduce((n, s) => n + s.count, 0);
    const reachedOffer = stages
      .filter((s) => ['offer', 'contracted'].includes(s.stage))
      .reduce((n, s) => n + s.count, 0);

    const pct = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

    const payload: JobFunnel = {
      stages,
      totalOpportunities: extra[0]?.total ?? 0,
      interviewRatePct: pct(reachedInterview, applied),
      offerRatePct: pct(reachedOffer, applied),
      weightedPipelineUsdMinor: stages
        .filter((s) => !['contracted'].includes(s.stage))
        .reduce((n, s) => n + s.weightedValueUsdMinor, 0),
      addedThisWeek: extra[0]?.added ?? 0,
      displayCurrency: 'USD',
    };
    res.json(payload);
  }),
);

// GET /api/jobs/:id
jobsRouter.get(
  '/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query<JobRow>(
      `SELECT ${SELECT} FROM jobs WHERE id = $1 AND user_id = $2`,
      [id, req.userId],
    );
    const row = rows[0];
    if (!row) throw notFound('job');
    res.json(toJob(row));
  }),
);

// POST /api/jobs
jobsRouter.post(
  '/',
  validate({ body: JobCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, JobCreate);
    const created = await withTransaction(async (client) => {
      const { rows } = await client.query<JobRow>(
        `INSERT INTO jobs (
           user_id, company, role, stage, engagement_type, source, location, remote,
           remote_region, rate_max_minor, cv_version_tag,
           rate_minor, rate_currency, rate_period, expected_value_usd_minor,
           probability, ats_score, jd_url, jd_text, contact_name, contact_email,
           next_action_at, next_action_note, applied_at, tags)
         VALUES ($1,$2,$3,COALESCE($4::job_stage,'sourced'),
                 COALESCE($5::engagement_type,'contract'),COALESCE($6::job_source,'other'),
                 $7,COALESCE($8,TRUE),$9::remote_region,$10,$11,
                 $12,$13,$14::rate_period,$15,COALESCE($16,10),$17,$18,$19,$20,$21,
                 $22,$23,$24,COALESCE($25::text[],'{}'))
         RETURNING ${SELECT}`,
        [
          req.userId, // 1
          b.company, // 2
          b.role, // 3
          b.stage ?? null, // 4
          b.engagementType ?? null, // 5
          b.source ?? null, // 6
          b.location ?? null, // 7
          b.remote ?? null, // 8
          b.remoteRegion ?? null, // 9
          b.rateMaxMinor ?? null, // 10
          b.cvVersionTag ?? null, // 11
          b.rate?.minor ?? null, // 12
          b.rate?.currency ?? null, // 13
          b.ratePeriod ?? null, // 14
          b.expectedValueUsdMinor ?? null, // 15
          b.probability ?? null, // 16
          b.atsScore ?? null, // 17
          b.jdUrl ?? null, // 18
          b.jdText ?? null, // 19
          b.contactName ?? null, // 20
          b.contactEmail ?? null, // 21
          b.nextActionAt ?? null, // 22
          b.nextActionNote ?? null, // 23
          b.appliedAt ?? null, // 24
          b.tags ?? null, // 25
        ],
      );
      const job = rows[0];
      if (!job) throw new Error('insert returned no row');
      // Seed the event log so velocity reporting has an origin point.
      await client.query(
        'INSERT INTO job_events (user_id, job_id, from_stage, to_stage) VALUES ($1,$2,NULL,$3)',
        [req.userId, job.id, job.stage],
      );
      return job;
    });
    res.status(201).json(toJob(created));
  }),
);

/** Maps contract field names onto columns for the PATCH builder. */
const UPDATABLE: Record<string, string> = {
  company: 'company',
  role: 'role',
  stage: 'stage',
  engagementType: 'engagement_type',
  source: 'source',
  location: 'location',
  remote: 'remote',
  remoteRegion: 'remote_region',
  rateMaxMinor: 'rate_max_minor',
  cvVersionTag: 'cv_version_tag',
  ratePeriod: 'rate_period',
  expectedValueUsdMinor: 'expected_value_usd_minor',
  probability: 'probability',
  atsScore: 'ats_score',
  jdUrl: 'jd_url',
  jdText: 'jd_text',
  contactName: 'contact_name',
  contactEmail: 'contact_email',
  nextActionAt: 'next_action_at',
  nextActionNote: 'next_action_note',
  appliedAt: 'applied_at',
  tags: 'tags',
};

// PATCH /api/jobs/:id
jobsRouter.patch(
  '/:id',
  validate({ params: IdParam, body: JobUpdate }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, JobUpdate) as Record<string, unknown>;

    const sets: string[] = [];
    const params: unknown[] = [id, req.userId];

    for (const [field, column] of Object.entries(UPDATABLE)) {
      if (field in b) sets.push(`${column} = $${params.push(b[field] ?? null)}`);
    }
    // `rate` spans two columns, so it is handled outside the loop.
    if ('rate' in b) {
      const rate = b.rate as { minor: number; currency: string } | null;
      sets.push(`rate_minor = $${params.push(rate?.minor ?? null)}`);
      sets.push(`rate_currency = $${params.push(rate?.currency ?? null)}`);
    }

    if (sets.length === 0) {
      // Nothing to change: return current state rather than a no-op UPDATE.
      const { rows } = await query<JobRow>(
        `SELECT ${SELECT} FROM jobs WHERE id = $1 AND user_id = $2`,
        [id, req.userId],
      );
      const row = rows[0];
      if (!row) throw notFound('job');
      res.json(toJob(row));
      return;
    }

    const { rows } = await query<JobRow>(
      `UPDATE jobs SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING ${SELECT}`,
      params,
    );
    const row = rows[0];
    if (!row) throw notFound('job');
    res.json(toJob(row));
  }),
);

/**
 * POST /api/jobs/:id/stage
 * Stage changes go through their own endpoint so every transition is logged.
 */
jobsRouter.post(
  '/:id/stage',
  validate({ params: IdParam, body: JobStageChange }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { stage, note } = body(req, JobStageChange);

    const updated = await withTransaction(async (client) => {
      // Lock the row so two concurrent moves cannot log contradictory events.
      const { rows: before } = await client.query<{ stage: Job['stage'] }>(
        'SELECT stage FROM jobs WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, req.userId],
      );
      const prev = before[0];
      if (!prev) throw notFound('job');

      const { rows } = await client.query<JobRow>(
        // $3 is cast explicitly: used bare in both the SET and the CASE,
        // Postgres deduces job_stage for one and text for the other and
        // rejects the statement ("inconsistent types deduced for parameter").
        `UPDATE jobs SET stage = $3::job_stage,
                applied_at = CASE WHEN $3::job_stage = 'applied' AND applied_at IS NULL
                                  THEN CURRENT_DATE ELSE applied_at END
          WHERE id = $1 AND user_id = $2 RETURNING ${SELECT}`,
        [id, req.userId, stage],
      );
      await client.query(
        `INSERT INTO job_events (user_id, job_id, from_stage, to_stage, note)
         VALUES ($1,$2,$3,$4,$5)`,
        [req.userId, id, prev.stage, stage, note ?? null],
      );
      const row = rows[0];
      if (!row) throw notFound('job');
      return row;
    });

    res.json(toJob(updated));
  }),
);

// GET /api/jobs/:id/events
jobsRouter.get(
  '/:id/events',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query(
      `SELECT id, job_id AS "jobId", from_stage AS "fromStage", to_stage AS "toStage",
              note, occurred_at AS "occurredAt"
         FROM job_events WHERE job_id = $1 AND user_id = $2
        ORDER BY occurred_at DESC`,
      [id, req.userId],
    );
    res.json({ items: rows, total: rows.length, limit: rows.length, offset: 0 });
  }),
);

// DELETE /api/jobs/:id
jobsRouter.delete(
  '/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rowCount } = await query('DELETE FROM jobs WHERE id = $1 AND user_id = $2', [
      id,
      req.userId,
    ]);
    if (!rowCount) throw notFound('job');
    res.status(204).end();
  }),
);
