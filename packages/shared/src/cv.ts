import { z } from 'zod';
import { IsoDateTime, Uuid } from './common.js';

/** A toggleable experience/project block in the modular CV builder. */
export const CvBlock = z.object({
  id: Uuid,
  kind: z.enum(['experience', 'project', 'education', 'certification', 'skill_group']),
  title: z.string().max(200),
  organisation: z.string().max(200).nullable(),
  startDate: z.string().max(20).nullable(),
  endDate: z.string().max(20).nullable(),
  bullets: z.array(z.string().max(600)).default([]),
  skills: z.array(z.string().max(60)).default([]),
  /** Included in the rendered CV - the Studio screen per-item switch. */
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});
export type CvBlock = z.infer<typeof CvBlock>;

export const CvProfile = z.object({
  id: Uuid,
  name: z.string().max(160),
  headline: z.string().max(240),
  summary: z.string().max(4000),
  email: z.string().email().nullable(),
  phone: z.string().max(40).nullable(),
  links: z.array(z.object({ label: z.string().max(40), url: z.string().url() })).default([]),
  blocks: z.array(CvBlock).default([]),
  updatedAt: IsoDateTime,
});
export type CvProfile = z.infer<typeof CvProfile>;

/**
 * A CV block before it is stored: no id, no enabled/sortOrder (the server
 * assigns order from array position and enables every imported block).
 */
export const CvBlockDraft = CvBlock.pick({
  kind: true,
  title: true,
  organisation: true,
  startDate: true,
  endDate: true,
  bullets: true,
  skills: true,
});
export type CvBlockDraft = z.infer<typeof CvBlockDraft>;

/**
 * The structured base CV the import returns for review, and the body of
 * PUT /api/cv/profile that replaces the default profile with it.
 */
export const CvProfileDraft = CvProfile.pick({
  name: true,
  headline: true,
  summary: true,
  email: true,
  phone: true,
  links: true,
}).extend({
  blocks: z.array(CvBlockDraft).max(60),
});
export type CvProfileDraft = z.infer<typeof CvProfileDraft>;

/** Largest CV file the import accepts, before base64 encoding. */
export const CV_IMPORT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * POST /api/cv/import - turn an uploaded CV into a CvProfileDraft.
 * Nothing is stored: the user reviews the draft, then PUTs it.
 */
export const CvImportRequest = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('pdf'),
    filename: z.string().max(200).optional(),
    contentBase64: z.string().min(1),
  }),
  z.object({
    source: z.literal('docx'),
    filename: z.string().max(200).optional(),
    contentBase64: z.string().min(1),
  }),
  z.object({
    source: z.literal('text'),
    text: z.string().min(80, 'paste the full CV text').max(100_000),
  }),
]);
export type CvImportRequest = z.infer<typeof CvImportRequest>;

export const SummaryTone = z.enum(['executive', 'technical', 'concise', 'impact']);
export type SummaryTone = z.infer<typeof SummaryTone>;

/** POST /api/cv/tailor - the Studio screen primary action. */
export const CvTailorRequest = z
  .object({
    profileId: Uuid.optional(),
    /** Either reference a tracked opportunity or paste a JD inline. */
    jobId: Uuid.optional(),
    jdText: z.string().min(40).max(60000).optional(),
    tone: SummaryTone.default('impact'),
    /** Keywords the user injected by tapping a missing-keyword chip. */
    injectKeywords: z.array(z.string().max(60)).max(40).default([]),
    /** Block ids to force-include regardless of relevance ranking. */
    pinnedBlockIds: z.array(Uuid).max(40).default([]),
    maxBullets: z.number().int().min(3).max(30).default(12),
    /** Skip the LLM call and return deterministic keyword analysis only. */
    analysisOnly: z.boolean().default(false),
  })
  .refine((v) => Boolean(v.jobId || v.jdText), { message: 'provide jobId or jdText' });
export type CvTailorRequest = z.infer<typeof CvTailorRequest>;

export const KeywordMatch = z.object({
  keyword: z.string(),
  /** How central the term is to the JD, 0-1. */
  weight: z.number().min(0).max(1),
  status: z.enum(['matched', 'weak', 'missing']),
  /** Where it was found in the profile, when matched. */
  evidenceBlockIds: z.array(Uuid).default([]),
  occurrencesInJd: z.number().int(),
});
export type KeywordMatch = z.infer<typeof KeywordMatch>;

export const AtsBand = z.enum(['strong', 'moderate', 'weak']);
export type AtsBand = z.infer<typeof AtsBand>;

/** DESIGN.md section 2: >= 85 emerald, 70-84 amber, < 70 rose. */
export function atsBand(score: number): AtsBand {
  if (score >= 85) return 'strong';
  if (score >= 70) return 'moderate';
  return 'weak';
}

export const CvTailorResponse = z.object({
  id: Uuid,
  jobId: Uuid.nullable(),
  atsScore: z.number().int().min(0).max(100),
  band: AtsBand,
  /** Score with the user pending keyword injections applied. */
  projectedAtsScore: z.number().int().min(0).max(100),
  keywords: z.array(KeywordMatch),
  matchedCount: z.number().int(),
  missingCount: z.number().int(),
  /** Rewritten professional summary in the requested tone. */
  tailoredSummary: z.string(),
  tone: SummaryTone,
  /** Rewritten bullets grouped by the CV block they belong to. */
  tailoredBlocks: z.array(
    z.object({
      blockId: Uuid,
      title: z.string(),
      relevance: z.number().min(0).max(1),
      bullets: z.array(z.string()),
      recommended: z.boolean(),
    }),
  ),
  fitIndicators: z.array(
    z.object({
      label: z.string(),
      verdict: z.enum(['pass', 'partial', 'gap']),
      detail: z.string(),
    }),
  ),
  /** false when the LLM was unavailable and heuristics produced the result. */
  llmUsed: z.boolean(),
  model: z.string().nullable(),
  createdAt: IsoDateTime,
});
export type CvTailorResponse = z.infer<typeof CvTailorResponse>;
