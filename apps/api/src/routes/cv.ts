import { Router } from 'express';
import { z } from 'zod';
import {
  CV_IMPORT_MAX_BYTES,
  CvImportRequest,
  CvProfileDraft,
  CvTailorRequest,
  Uuid,
  atsBand,
  type CvBlock,
  type CvProfile,
  type CvTailorResponse,
} from '@soloops/shared';
import { query, withTransaction, type Queryable } from '../db/pool.ts';
import { analyse, blockRelevance, fitIndicators } from '../lib/ats.ts';
import { importCv } from '../lib/cv-import-llm.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { tailorWithLlm } from '../lib/tailor-llm.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';
import { renderCvPdf } from '../pdf/cv.ts';
import { pdfFilename } from '../pdf/filename.ts';
import { storeDocument } from '../drive/store.ts';

export const cvRouter = Router();

const IdParam = z.object({ id: Uuid });

/** `?download=1` switches Content-Disposition from inline to attachment. */
const PdfQuery = z.object({
  download: z
    .enum(['0', '1', 'true', 'false'])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
});

async function loadProfile(userId: string, profileId?: string): Promise<CvProfile> {
  const { rows } = await query<CvProfile>(
    `SELECT id, name, headline, summary, email, phone, links,
            updated_at AS "updatedAt"
       FROM cv_profiles
      WHERE user_id = $1 AND ($2::uuid IS NULL OR id = $2)
      ORDER BY is_default DESC, updated_at DESC
      LIMIT 1`,
    [userId, profileId ?? null],
  );
  const profile = rows[0];
  if (!profile) throw notFound('cv profile');

  const { rows: blocks } = await query<CvBlock>(
    `SELECT id, kind, title, organisation, start_date AS "startDate", end_date AS "endDate",
            bullets, skills, enabled, sort_order AS "sortOrder"
       FROM cv_blocks WHERE profile_id = $1 ORDER BY sort_order, created_at`,
    [profile.id],
  );
  return { ...profile, blocks };
}

// GET /api/cv/profile - the default profile with its blocks.
cvRouter.get(
  '/profile',
  asyncRoute(async (req, res) => {
    res.json(await loadProfile(req.userId));
  }),
);

/**
 * POST /api/cv/import
 *
 * Reads an uploaded CV and returns it as a CvProfileDraft for the user to
 * review. Stores nothing: the draft only becomes the base CV through
 * PUT /api/cv/profile, so a bad parse never silently replaces a good CV.
 */
cvRouter.post(
  '/import',
  validate({ body: CvImportRequest }),
  asyncRoute(async (req, res) => {
    const input = body(req, CvImportRequest);
    if (input.source !== 'text') {
      const bytes = Buffer.byteLength(input.contentBase64, 'base64');
      if (bytes > CV_IMPORT_MAX_BYTES) {
        throw badRequest(
          `that file is ${(bytes / 1024 / 1024).toFixed(1)} MB; the limit is ${CV_IMPORT_MAX_BYTES / 1024 / 1024} MB`,
        );
      }
    }
    res.json(await importCv(input));
  }),
);

/**
 * PUT /api/cv/profile
 *
 * Replaces the default profile -- details and every block -- with the
 * reviewed draft. The profile row keeps its id so tailoring history still
 * points at it. Stored ATS scores on opportunities were computed against the
 * old CV and would now mislead, so they are cleared in the same transaction;
 * the next tailoring run recomputes them.
 */
cvRouter.put(
  '/profile',
  validate({ body: CvProfileDraft }),
  asyncRoute(async (req, res) => {
    const draft = body(req, CvProfileDraft);
    await withTransaction((client) => replaceBaseCv(client, req.userId, draft));
    res.json(await loadProfile(req.userId));
  }),
);

/**
 * The body of PUT /api/cv/profile. Takes the transaction's client so the
 * caller owns COMMIT/ROLLBACK -- the route commits, tests roll back.
 * Returns the profile id.
 */
export async function replaceBaseCv(
  client: Queryable,
  userId: string,
  draft: CvProfileDraft,
): Promise<string> {
  const { rows: existing } = await client.query<{ id: string }>(
    `SELECT id FROM cv_profiles WHERE user_id = $1
      ORDER BY is_default DESC, updated_at DESC LIMIT 1 FOR UPDATE`,
    [userId],
  );

  let profileId = existing[0]?.id;
  const details = [
    draft.name,
    draft.headline,
    draft.summary,
    draft.email,
    draft.phone,
    JSON.stringify(draft.links),
  ];
  if (profileId) {
    await client.query(
      `UPDATE cv_profiles
          SET name = $3, headline = $4, summary = $5, email = $6, phone = $7,
              links = $8::jsonb, is_default = TRUE
        WHERE id = $1 AND user_id = $2`,
      [profileId, userId, ...details],
    );
    await client.query('DELETE FROM cv_blocks WHERE profile_id = $1', [profileId]);
  } else {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO cv_profiles (user_id, name, headline, summary, email, phone, links, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,TRUE) RETURNING id`,
      [userId, ...details],
    );
    profileId = rows[0]!.id;
  }

  for (const [index, b] of draft.blocks.entries()) {
    await client.query(
      `INSERT INTO cv_blocks (user_id, profile_id, kind, title, organisation,
                              start_date, end_date, bullets, skills, enabled, sort_order)
       VALUES ($1,$2,$3::cv_block_kind,$4,$5,$6,$7,$8::text[],$9::text[],TRUE,$10)`,
      [userId, profileId, b.kind, b.title, b.organisation, b.startDate, b.endDate, b.bullets, b.skills, index],
    );
  }

  await client.query('UPDATE jobs SET ats_score = NULL WHERE user_id = $1', [userId]);
  return profileId;
}

// GET /api/cv/profile/:id
cvRouter.get(
  '/profile/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    res.json(await loadProfile(req.userId, id));
  }),
);

/** PATCH /api/cv/blocks/:id - the Studio screen per-block enable switch. */
const BlockPatch = z.object({
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  bullets: z.array(z.string().max(600)).optional(),
  skills: z.array(z.string().max(60)).optional(),
  title: z.string().max(200).optional(),
});

cvRouter.patch(
  '/blocks/:id',
  validate({ params: IdParam, body: BlockPatch }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, BlockPatch);

    const sets: string[] = [];
    const params: unknown[] = [id, req.userId];
    const columns: Record<keyof typeof b, string> = {
      enabled: 'enabled',
      sortOrder: 'sort_order',
      bullets: 'bullets',
      skills: 'skills',
      title: 'title',
    };
    for (const [field, column] of Object.entries(columns)) {
      const value = b[field as keyof typeof b];
      if (value !== undefined) sets.push(`${column} = $${params.push(value)}`);
    }
    if (sets.length === 0) throw badRequest('no fields to update');

    const { rows } = await query<CvBlock>(
      `UPDATE cv_blocks SET ${sets.join(', ')}
        WHERE id = $1 AND user_id = $2
        RETURNING id, kind, title, organisation, start_date AS "startDate",
                  end_date AS "endDate", bullets, skills, enabled,
                  sort_order AS "sortOrder"`,
      params,
    );
    const row = rows[0];
    if (!row) throw notFound('cv block');
    res.json(row);
  }),
);

/**
 * POST /api/cv/tailor
 *
 * Deterministic keyword analysis always runs and always shapes the response.
 * The LLM rewrite is additive: when it is unavailable the original bullets are
 * returned and `llmUsed` is false, so the screen degrades to "ranked and
 * scored" rather than erroring.
 */
cvRouter.post(
  '/tailor',
  validate({ body: CvTailorRequest }),
  asyncRoute(async (req, res) => {
    const input = body(req, CvTailorRequest);

    // Resolve the JD: either inline text or the stored text on an opportunity.
    let jdText = input.jdText ?? '';
    let jobId: string | null = input.jobId ?? null;
    if (!jdText && jobId) {
      const { rows } = await query<{ jdText: string | null }>(
        'SELECT jd_text AS "jdText" FROM jobs WHERE id = $1 AND user_id = $2',
        [jobId, req.userId],
      );
      if (rows.length === 0) throw notFound('job');
      const stored = rows[0]?.jdText;
      if (!stored) throw badRequest('this opportunity has no stored JD text; pass jdText');
      jdText = stored;
    }

    const profile = await loadProfile(req.userId, input.profileId);
    const enabledBlocks = (profile.blocks ?? []).filter((b) => b.enabled);
    if (enabledBlocks.length === 0) {
      throw badRequest('no enabled CV blocks to tailor; enable at least one');
    }

    // Score as the CV stands, and again with the user's pending chip taps, so
    // the gauge can show "92% -> 96% if you inject these".
    const current = analyse(jdText, enabledBlocks);
    const projected =
      input.injectKeywords.length > 0
        ? analyse(jdText, enabledBlocks, { injectKeywords: input.injectKeywords })
        : current;

    // Rank blocks by JD relevance, keeping anything the user pinned.
    const pinned = new Set(input.pinnedBlockIds);
    const ranked = enabledBlocks
      .map((b) => ({ block: b, relevance: blockRelevance(jdText, b) }))
      .sort((a, b) => {
        const aPinned = pinned.has(a.block.id) ? 1 : 0;
        const bPinned = pinned.has(b.block.id) ? 1 : 0;
        return bPinned - aPinned || b.relevance - a.relevance;
      });

    let tailoredSummary = profile.summary;
    let rewritten = new Map<string, string[]>();
    let llmUsed = false;
    let model: string | null = null;

    if (!input.analysisOnly) {
      const result = await tailorWithLlm({
        jdText,
        summary: profile.summary,
        headline: profile.headline,
        blocks: ranked.map((r) => r.block),
        tone: input.tone,
        maxBullets: input.maxBullets,
        emphasise: input.injectKeywords,
      });
      if (result) {
        llmUsed = true;
        model = result.model;
        tailoredSummary = result.output.summary;
        rewritten = new Map(result.output.blocks.map((b) => [b.blockId, b.bullets]));
      }
    }

    // Spread the bullet budget across the highest-relevance blocks first.
    let remaining = input.maxBullets;
    const tailoredBlocks = ranked.map(({ block, relevance }, index) => {
      const bullets = rewritten.get(block.id) ?? block.bullets;
      const share = index === 0 ? Math.min(4, remaining) : Math.min(3, remaining);
      const kept = bullets.slice(0, Math.max(0, share));
      remaining -= kept.length;
      return {
        blockId: block.id,
        title: block.title,
        relevance,
        bullets: kept,
        // Surfaced as the "recommended" flag on the block toggle.
        recommended: relevance >= 0.15 || pinned.has(block.id),
      };
    });

    const payload: CvTailorResponse = {
      id: crypto.randomUUID(),
      jobId,
      atsScore: current.score,
      band: atsBand(current.score),
      projectedAtsScore: projected.score,
      keywords: current.keywords,
      matchedCount: current.matchedCount,
      missingCount: current.missingCount,
      tailoredSummary,
      tone: input.tone,
      tailoredBlocks,
      fitIndicators: fitIndicators(jdText, enabledBlocks, current),
      llmUsed,
      model,
      createdAt: new Date().toISOString(),
    };

    // Persist the run: it is the ATS history and lets a tailoring be reopened.
    await query(
      `INSERT INTO cv_tailor_runs
         (id, user_id, profile_id, job_id, tone, ats_score, projected_ats_score,
          result, llm_used, model)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        payload.id,
        req.userId,
        profile.id,
        jobId,
        input.tone,
        payload.atsScore,
        payload.projectedAtsScore,
        JSON.stringify(payload),
        llmUsed,
        model,
      ],
    );

    // Keep the opportunity's badge in step with the latest tailoring.
    if (jobId) {
      await query('UPDATE jobs SET ats_score = $3 WHERE id = $1 AND user_id = $2', [
        jobId,
        req.userId,
        payload.atsScore,
      ]);
    }

    res.status(201).json(payload);
  }),
);

// GET /api/cv/tailor/history
cvRouter.get(
  '/tailor/history',
  asyncRoute(async (req, res) => {
    const { rows } = await query(
      `SELECT r.id, r.job_id AS "jobId", j.company, j.role, r.tone,
              r.ats_score AS "atsScore", r.projected_ats_score AS "projectedAtsScore",
              r.llm_used AS "llmUsed", r.model, r.created_at AS "createdAt"
         FROM cv_tailor_runs r
         LEFT JOIN jobs j ON j.id = r.job_id
        WHERE r.user_id = $1
        ORDER BY r.created_at DESC
        LIMIT 50`,
      [req.userId],
    );
    res.json({ items: rows, total: rows.length, limit: 50, offset: 0 });
  }),
);

// GET /api/cv/tailor/:id - replay a stored tailoring verbatim.
cvRouter.get(
  '/tailor/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query<{ result: CvTailorResponse }>(
      'SELECT result FROM cv_tailor_runs WHERE id = $1 AND user_id = $2',
      [id, req.userId],
    );
    const row = rows[0];
    if (!row) throw notFound('tailor run');
    res.json(row.result);
  }),
);

/**
 * GET /api/cv/tailor/:id/pdf
 *
 * Renders a stored tailoring as a CV PDF.
 *
 * The tailored bullets are merged onto their source blocks, which supply the
 * things a tailoring never changes -- employer, dates, kind. A tailored block
 * that no longer has a source block (the user deleted it after tailoring) is
 * dropped rather than rendered without its employer and dates, and blocks the
 * user has since disabled stay out. Nothing here can introduce a line the
 * tailoring step did not produce.
 */
cvRouter.get(
  '/tailor/:id/pdf',
  validate({ params: IdParam, query: PdfQuery }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { download } = queryOf(req, PdfQuery);
    const { pdf, filename } = await tailoredCvPdf(id, req.userId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdf.length));
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    );
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.end(pdf);
  }),
);

/**
 * POST /api/cv/tailor/:id/drive
 *
 * Render the tailoring and file it under SoloOps/01_Tailored_CVs.
 */
cvRouter.post(
  '/tailor/:id/drive',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { pdf, filename } = await tailoredCvPdf(id, req.userId);
    const doc = await storeDocument({
      userId: req.userId,
      kind: 'tailored_cv',
      filename,
      mimeType: 'application/pdf',
      content: pdf,
      tailorRunId: id,
    });
    res.status(201).json(doc);
  }),
);

/**
 * Render a stored tailoring. Shared by the PDF download and the Drive upload,
 * so the filed document is byte-identical to the one you can download.
 */
async function tailoredCvPdf(
  id: string,
  userId: string,
): Promise<{ pdf: Buffer; filename: string }> {
  const { rows } = await query<{ result: CvTailorResponse; profileId: string | null }>(
    `SELECT result, profile_id AS "profileId"
       FROM cv_tailor_runs WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  const run = rows[0];
  if (!run) throw notFound('tailor run');
  const result = run.result;

  const { rows: profileRows } = await query<{
    id: string;
    name: string;
    headline: string;
    email: string | null;
    phone: string | null;
    links: Array<{ label: string; url: string }>;
  }>(
    `SELECT id, name, headline, email, phone, links
       FROM cv_profiles
      WHERE user_id = $1 AND ($2::uuid IS NULL OR id = $2)
      ORDER BY (id = $2::uuid) DESC NULLS LAST, is_default DESC
      LIMIT 1`,
    [userId, run.profileId],
  );
  const profile = profileRows[0];
  if (!profile) throw notFound('cv profile');

  const { rows: blocks } = await query<CvBlock>(
    `SELECT id, kind, title, organisation, start_date AS "startDate",
            end_date AS "endDate", bullets, skills, enabled,
            sort_order AS "sortOrder"
       FROM cv_blocks
      WHERE profile_id = $1 AND enabled
      ORDER BY sort_order, created_at`,
    [profile.id],
  );

  const tailoredById = new Map(result.tailoredBlocks.map((b) => [b.blockId, b]));
  const rendered: CvBlock[] = blocks.map((block) => {
    const tailored = tailoredById.get(block.id);
    return tailored && tailored.bullets.length > 0 ? { ...block, bullets: tailored.bullets } : block;
  });

  let tailoredFor: { company: string; role: string } | null = null;
  if (result.jobId) {
    const { rows: jobRows } = await query<{ company: string; role: string }>(
      'SELECT company, role FROM jobs WHERE id = $1 AND user_id = $2',
      [result.jobId, userId],
    );
    tailoredFor = jobRows[0] ?? null;
  }

  const pdf = await renderCvPdf({
    name: profile.name,
    headline: profile.headline,
    summary: result.tailoredSummary,
    email: profile.email,
    phone: profile.phone,
    links: profile.links ?? [],
    blocks: rendered,
    tailoredFor,
    atsScore: result.atsScore,
    // A stored tailoring never changes, so its createdAt keeps the render
    // byte-stable and re-filing it to Drive becomes a no-op.
    date: new Date(result.createdAt),
  });

  return { pdf, filename: pdfFilename(profile.name, 'CV', tailoredFor?.company) };
}
