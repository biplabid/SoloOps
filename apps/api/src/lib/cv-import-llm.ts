/**
 * Base CV import: turn an uploaded CV (PDF, DOCX or pasted text) into the
 * structured profile + blocks the Studio scores against.
 *
 * Unlike tailoring there is no deterministic fallback -- splitting free-form
 * CV prose into roles, dates and bullets is the whole job -- so every failure
 * here surfaces to the user as an error instead of a degraded result.
 *
 * PDFs go to Claude as a native document block, so layout (columns, tables)
 * is read the way a person would read it. DOCX is reduced to plain text with
 * mammoth first; the API does not take Word files directly.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
// Same v3/v4 boundary as tailor-llm.ts: the SDK helper takes a Zod v4 schema.
import * as z from 'zod/v4';
import mammoth from 'mammoth';
import type { CvImportRequest, CvProfileDraft } from '@soloops/shared';
import { config } from '../config.ts';
import { badRequest, upstreamUnavailable } from './errors.ts';
import { logger } from './logger.ts';

const ImportedCv = z.object({
  name: z.string().describe("The candidate's full name as written on the CV"),
  headline: z
    .string()
    .describe('One-line professional headline: their title or the title line under the name. Empty string if none'),
  summary: z
    .string()
    .describe('The profile/summary paragraph, verbatim or lightly joined. Empty string if the CV has none'),
  email: z.string().nullable().describe('Email address, or null'),
  phone: z.string().nullable().describe('Phone number as written, or null'),
  links: z
    .array(z.object({ label: z.string(), url: z.string() }))
    .describe('LinkedIn, GitHub, portfolio and similar links, with a short label'),
  blocks: z
    .array(
      z.object({
        kind: z.enum(['experience', 'project', 'education', 'certification', 'skill_group']),
        title: z
          .string()
          .describe('Job title for experience; project, degree or certification name otherwise; group name for skill_group'),
        organisation: z.string().nullable().describe('Employer, client, school or issuer, or null'),
        startDate: z.string().nullable().describe('Start as written, e.g. "Jan 2021" or "2019", or null'),
        endDate: z.string().nullable().describe('End as written, "Present" for current roles, or null'),
        bullets: z.array(z.string()).describe('Achievement/responsibility bullets, verbatim'),
        skills: z
          .array(z.string())
          .describe('Technologies, tools and skills this entry names, each a short term like "Kubernetes"'),
      }),
    )
    .describe('Every role, project, education entry, certification and skills section, in CV order'),
});

const SYSTEM = `You convert a candidate's CV into structured data for a CV-tailoring tool. The output becomes their base CV, which is later scored against job descriptions by keyword matching.

Rules you must not break:
- Transcribe; never invent. Every name, employer, date, number and technology must appear in the CV. If a field is absent, use null or an empty string or array.
- Keep bullets in the candidate's own words. You may join a bullet that was split across lines, and drop bullet symbols, but do not rephrase, merge or summarise bullets.
- One block per role. If someone held two titles at one employer, emit two experience blocks.
- Put a skills or technologies section into skill_group blocks, one per heading the CV uses (or one block titled "Skills" if it has no headings), with the terms in \`skills\` and no bullets.
- For every other block, list in \`skills\` the technologies and tools that block itself mentions. This list drives keyword matching, so be thorough but only use terms present in that block.
- Keep entries in the order the CV presents them.`;

/** Field limits from the shared CvProfile contract; the model does not know them. */
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function normaliseUrl(raw: string): string | null {
  const candidate = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
  try {
    return new URL(candidate).toString();
  } catch {
    return null;
  }
}

function toDraft(out: z.infer<typeof ImportedCv>): CvProfileDraft {
  const email = out.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email.trim()) ? out.email.trim() : null;
  return {
    name: clip(out.name.trim() || 'My CV', 160),
    headline: clip(out.headline.trim(), 240),
    summary: clip(out.summary.trim(), 4000),
    email,
    phone: out.phone ? clip(out.phone.trim(), 40) : null,
    links: out.links
      .map((l) => ({ label: clip(l.label.trim() || 'Link', 40), url: normaliseUrl(l.url) }))
      .filter((l): l is { label: string; url: string } => l.url !== null)
      .slice(0, 10),
    blocks: out.blocks.slice(0, 60).map((b) => ({
      kind: b.kind,
      title: clip(b.title.trim() || 'Untitled', 200),
      organisation: b.organisation ? clip(b.organisation.trim(), 200) : null,
      startDate: b.startDate ? clip(b.startDate.trim(), 20) : null,
      endDate: b.endDate ? clip(b.endDate.trim(), 20) : null,
      bullets: b.bullets.map((x) => x.trim()).filter(Boolean).map((x) => clip(x, 600)),
      // De-duplicated, case-insensitively: a repeated skill adds no signal.
      skills: [...new Map(b.skills.map((s) => [s.trim().toLowerCase(), clip(s.trim(), 60)])).values()].filter(
        Boolean,
      ),
    })),
  };
}

/** Builds the user turn: the CV itself, as a PDF document or as text. */
async function cvContent(input: CvImportRequest): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  const instruction: Anthropic.Beta.BetaTextBlockParam = {
    type: 'text',
    text: 'Convert this CV into the structured base CV.',
  };

  if (input.source === 'pdf') {
    return [
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: input.contentBase64 },
      },
      instruction,
    ];
  }

  let text: string;
  if (input.source === 'docx') {
    try {
      const result = await mammoth.extractRawText({
        buffer: Buffer.from(input.contentBase64, 'base64'),
      });
      text = result.value;
    } catch (err) {
      logger.warn({ err }, 'cv import: docx extraction failed');
      throw badRequest('could not read that Word file; save it as .docx or PDF and try again');
    }
  } else {
    text = input.text;
  }

  if (text.trim().length < 80) {
    throw badRequest('the CV has almost no readable text; if it is a scanned image, upload it as a PDF');
  }
  return [{ type: 'text', text: `<cv>\n${text}\n</cv>` }, instruction];
}

export async function importCv(input: CvImportRequest): Promise<CvProfileDraft> {
  if (!config.ANTHROPIC_API_KEY) {
    throw upstreamUnavailable('CV import needs ANTHROPIC_API_KEY configured on the server');
  }

  const client = new Anthropic({
    apiKey: config.ANTHROPIC_API_KEY,
    maxRetries: 2,
    // A long, multi-page CV can take a while to transcribe.
    timeout: 180_000,
  });

  const content = await cvContent(input);

  let response;
  try {
    response = await client.beta.messages.parse({
      model: config.CV_TAILOR_MODEL,
      max_tokens: 16_000,
      output_config: {
        // Faithful transcription with some judgement about block boundaries.
        effort: config.CV_IMPORT_EFFORT,
        format: zodOutputFormat(ImportedCv),
      },
      // A refused request returns no content; let the server retry it on a
      // fallback model rather than failing the import outright.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      logger.error('cv import: ANTHROPIC_API_KEY rejected');
      throw upstreamUnavailable('the CV reader is misconfigured (API key rejected)');
    }
    if (err instanceof Anthropic.RateLimitError) {
      throw upstreamUnavailable('the CV reader is busy; try again in a minute');
    }
    if (err instanceof Anthropic.BadRequestError) {
      // Most often an unreadable or password-protected PDF.
      logger.warn({ err: err.message }, 'cv import: bad request');
      throw badRequest('that file could not be read; check it opens normally and is not password-protected');
    }
    if (err instanceof Anthropic.APIError) {
      logger.warn({ status: err.status, err: err.message }, 'cv import: API error');
      throw upstreamUnavailable('the CV reader is unavailable; try again shortly');
    }
    throw err;
  }

  if (response.stop_reason === 'refusal') {
    logger.warn({ category: response.stop_details?.category }, 'cv import: model declined');
    throw upstreamUnavailable('the CV reader declined this file; try pasting the text instead');
  }
  if (response.stop_reason === 'max_tokens') {
    throw badRequest('that CV is too long to import in one go; trim older roles and try again');
  }
  const parsed = response.parsed_output;
  if (!parsed) {
    throw upstreamUnavailable('the CV reader returned something unusable; try again');
  }

  const draft = toDraft(parsed);
  if (draft.blocks.length === 0) {
    throw badRequest('no roles, projects or education were found in that CV');
  }
  return draft;
}
