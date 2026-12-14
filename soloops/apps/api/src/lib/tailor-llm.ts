/**
 * LLM rewriting half of /api/cv/tailor.
 *
 * The deterministic analysis in ats.ts always runs. This module only rewrites
 * prose - the summary and the bullets - and it is strictly optional: with no
 * ANTHROPIC_API_KEY, or on any API failure, the caller keeps the heuristic
 * result and reports llmUsed: false rather than failing the request. Nothing
 * in the Studio screen depends on the rewrite to render.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
// The SDK's structured-output helper takes a Zod v4 schema, while the shared
// API contracts are written against the v3 classic API. Importing the v4
// subpath here keeps that boundary local to this file.
import * as z from 'zod/v4';
import type { CvBlock, SummaryTone } from '@soloops/shared';
import { config } from '../config.ts';
import { logger } from './logger.ts';

/** Shape the model must return. */
const TailoredOutput = z.object({
  summary: z
    .string()
    .describe('Rewritten professional summary, 2-3 sentences, first person implied, no name'),
  blocks: z
    .array(
      z.object({
        blockId: z.string().describe('The id of the CV block these bullets belong to'),
        bullets: z
          .array(z.string())
          .describe('Rewritten achievement bullets: action, scope, measurable outcome'),
      }),
    )
    .describe('One entry per block supplied, in the same order'),
});

export type TailoredOutput = z.infer<typeof TailoredOutput>;

const TONE_GUIDANCE: Record<SummaryTone, string> = {
  executive: 'Lead with business outcomes, ownership and scale. Avoid tool names in the summary.',
  technical: 'Name the concrete technologies and architectural decisions. Precision over polish.',
  concise: 'Strip every adjective. Shortest phrasing that still carries the evidence.',
  impact: 'Foreground measurable results - percentages, revenue, latency, headcount, scale.',
};

const SYSTEM = `You rewrite a freelance technology consultant's CV so it reads as a strong match for one specific job description.

Rules you must not break:
- Use only facts present in the supplied CV blocks. Never invent an employer, a date, a metric, a certification or a technology the candidate has not listed.
- If a JD keyword is missing from the candidate's material, leave it out. Do not imply experience they did not state.
- Keep every bullet to one line, under 220 characters, starting with a past-tense verb.
- Preserve numbers exactly as given. Do not round, inflate or add new ones.
- Return bullets for every block you are given, in the order given, even when a block needs no change.`;

type TailorInput = {
  jdText: string;
  summary: string;
  headline: string;
  blocks: CvBlock[];
  tone: SummaryTone;
  maxBullets: number;
  /** Terms the user explicitly asked to foreground, where evidence exists. */
  emphasise: string[];
};

/**
 * Returns the rewritten prose, or null when the LLM is unavailable or
 * declined. A null return is a normal outcome, not an error.
 */
export async function tailorWithLlm(input: TailorInput): Promise<
  { output: TailoredOutput; model: string } | null
> {
  if (!config.ANTHROPIC_API_KEY) return null;

  const client = new Anthropic({
    apiKey: config.ANTHROPIC_API_KEY,
    maxRetries: 2, // retries 429/5xx/connection errors with backoff
    timeout: 60_000,
  });

  // JDs run long and most of the tail is boilerplate; the first ~8k
  // characters reliably carry the requirements.
  const jd = input.jdText.slice(0, 8000);

  const blocksForModel = input.blocks.map((b) => ({
    blockId: b.id,
    title: b.title,
    organisation: b.organisation,
    period: [b.startDate, b.endDate].filter(Boolean).join(' - ') || null,
    skills: b.skills,
    bullets: b.bullets,
  }));

  const userContent = [
    '<job_description>',
    jd,
    '</job_description>',
    '',
    '<candidate_summary>',
    input.summary || '(none on file)',
    '</candidate_summary>',
    '',
    `<candidate_headline>${input.headline}</candidate_headline>`,
    '',
    '<cv_blocks>',
    JSON.stringify(blocksForModel, null, 2),
    '</cv_blocks>',
    '',
    `<tone>${input.tone}: ${TONE_GUIDANCE[input.tone]}</tone>`,
    `<max_bullets_total>${input.maxBullets}</max_bullets_total>`,
    input.emphasise.length
      ? `<emphasise>Foreground these JD terms where the CV already evidences them: ${input.emphasise.join(', ')}</emphasise>`
      : '',
    '',
    'Rewrite the summary and the bullets for this job description.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await client.beta.messages.parse({
      model: config.CV_TAILOR_MODEL,
      max_tokens: 16_000,
      // Rewriting from supplied facts does not need deep reasoning.
      output_config: {
        effort: config.CV_TAILOR_EFFORT,
        format: zodOutputFormat(TailoredOutput),
      },
      // A CV rewrite should never trip a safety classifier, but a refused
      // request returns no content at all, so let the server retry it on a
      // fallback model rather than dropping the user's tailoring.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: userContent }],
    });

    if (response.stop_reason === 'refusal') {
      logger.warn(
        { category: response.stop_details?.category },
        'cv tailor: model declined, falling back to heuristics',
      );
      return null;
    }
    if (response.stop_reason === 'max_tokens') {
      logger.warn('cv tailor: hit max_tokens, output may be truncated - falling back');
      return null;
    }

    const parsed = response.parsed_output;
    if (!parsed) {
      logger.warn('cv tailor: structured output did not parse, falling back to heuristics');
      return null;
    }

    return { output: parsed, model: response.model };
  } catch (err) {
    // Every failure mode here is non-fatal: the caller still has a complete
    // deterministic result to return.
    if (err instanceof Anthropic.AuthenticationError) {
      logger.error('cv tailor: ANTHROPIC_API_KEY rejected');
    } else if (err instanceof Anthropic.RateLimitError) {
      logger.warn('cv tailor: rate limited after retries');
    } else if (err instanceof Anthropic.BadRequestError) {
      // Usually a request we built wrong - worth a loud log.
      logger.error({ err: err.message }, 'cv tailor: bad request');
    } else if (err instanceof Anthropic.APIError) {
      logger.warn({ status: err.status, err: err.message }, 'cv tailor: API error');
    } else {
      logger.warn({ err }, 'cv tailor: unexpected failure');
    }
    return null;
  }
}
