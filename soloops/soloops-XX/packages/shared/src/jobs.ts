import { z } from 'zod';
import { Currency, IsoDate, IsoDateTime, Money, Paging, Uuid, pageOf } from './common.js';

/** Opportunity CRM stages, in funnel order - drives the Command Center funnel. */
export const JobStage = z.enum([
  'sourced',
  'cv_tailored',
  'applied',
  'screening',
  'interviewing',
  'offer',
  'contracted',
  'rejected',
  'withdrawn',
]);
export type JobStage = z.infer<typeof JobStage>;

export const JOB_FUNNEL_ORDER: JobStage[] = [
  'sourced',
  'cv_tailored',
  'applied',
  'screening',
  'interviewing',
  'offer',
  'contracted',
];

/**
 * The Kanban board's columns, which are not one-to-one with stages.
 *
 * The design specifies six columns; the schema carries eight stages because
 * `screening` is a real distinction worth recording even though the board
 * shows it inside Interviewing. Grouping here keeps the board faithful to the
 * design without throwing away data the funnel metrics use.
 */
export const KANBAN_COLUMNS = [
  { id: 'wishlist', label: 'Wishlist', stages: ['sourced'] },
  { id: 'cv_tailored', label: 'CV Tailored', stages: ['cv_tailored'] },
  { id: 'applied', label: 'Applied', stages: ['applied'] },
  { id: 'interviewing', label: 'Interviewing', stages: ['screening', 'interviewing'] },
  { id: 'offer', label: 'Offer', stages: ['offer'] },
  { id: 'won', label: 'Won / Active', stages: ['contracted'] },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  stages: ReadonlyArray<JobStage>;
}>;

export type KanbanColumnId = (typeof KANBAN_COLUMNS)[number]['id'];

/** The stage a card moves to when dropped on a column. */
export function primaryStageFor(columnId: KanbanColumnId): JobStage {
  const column = KANBAN_COLUMNS.find((c) => c.id === columnId);
  // Interviewing holds two stages; dropping onto it means `interviewing`.
  return (column?.stages.at(-1) ?? 'sourced') as JobStage;
}

/**
 * Timezone overlap windows rather than continents, because overlap is what
 * decides whether a remote role is workable from IST.
 */
export const RemoteRegion = z.enum(['global', 'us_overlap', 'eu', 'apac', 'other']);
export type RemoteRegion = z.infer<typeof RemoteRegion>;

export const REMOTE_REGION_LABELS: Record<RemoteRegion, string> = {
  global: 'Global',
  us_overlap: 'US Overlap',
  eu: 'EU',
  apac: 'APAC',
  other: 'Other',
};

export const EngagementType = z.enum(['full_time', 'contract', 'retainer', 'project']);
export const JobSource = z.enum(['linkedin', 'upwork', 'referral', 'inbound', 'job_board', 'other']);
export const RatePeriod = z.enum(['hour', 'day', 'month', 'year', 'fixed']);

export const Job = z.object({
  id: Uuid,
  company: z.string().min(1).max(160),
  role: z.string().min(1).max(160),
  stage: JobStage,
  engagementType: EngagementType,
  source: JobSource,
  location: z.string().max(160).nullable(),
  remote: z.boolean(),
  /** Timezone overlap window; drives the region filter pills. */
  remoteRegion: RemoteRegion.nullable(),
  /** Quoted or offered rate, or the bottom of a range. */
  rate: Money.nullable(),
  /** Top of the published range, e.g. the $100 in "$80-$100/hr". */
  rateMaxMinor: z.number().int().min(0).nullable(),
  ratePeriod: RatePeriod.nullable(),
  /** Which tailored CV went out, e.g. "v2.4-FinTech". Free text. */
  cvVersionTag: z.string().max(40).nullable(),
  /** Expected contract value normalised to USD minor units, for forecasting. */
  expectedValueUsdMinor: z.number().int().nullable(),
  /** 0-100 close probability; weights the revenue projection tab. */
  probability: z.number().int().min(0).max(100),
  atsScore: z.number().int().min(0).max(100).nullable(),
  jdUrl: z.string().url().nullable(),
  jdText: z.string().max(60000).nullable(),
  contactName: z.string().max(160).nullable(),
  contactEmail: z.string().email().nullable(),
  nextActionAt: IsoDateTime.nullable(),
  nextActionNote: z.string().max(500).nullable(),
  appliedAt: IsoDate.nullable(),
  tags: z.array(z.string().max(40)).default([]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Job = z.infer<typeof Job>;

export const JobCreate = Job.omit({ id: true, createdAt: true, updatedAt: true }).partial({
  stage: true,
  engagementType: true,
  source: true,
  location: true,
  remote: true,
  remoteRegion: true,
  rate: true,
  rateMaxMinor: true,
  ratePeriod: true,
  cvVersionTag: true,
  expectedValueUsdMinor: true,
  probability: true,
  atsScore: true,
  jdUrl: true,
  jdText: true,
  contactName: true,
  contactEmail: true,
  nextActionAt: true,
  nextActionNote: true,
  appliedAt: true,
  tags: true,
});
export type JobCreate = z.infer<typeof JobCreate>;

export const JobUpdate = JobCreate.partial();
export type JobUpdate = z.infer<typeof JobUpdate>;

export const JobListQuery = Paging.extend({
  stage: JobStage.optional(),
  source: JobSource.optional(),
  q: z.string().max(160).optional(),
  remote: z.coerce.boolean().optional(),
  region: RemoteRegion.optional(),
  /**
   * Compensation floor, in minor units of the job's own currency.
   *
   * Compared against the job's rate, not a normalised USD value: the slider
   * shows one currency and mixing them would make the filter silently wrong.
   * Jobs with no rate are excluded once a floor is set -- an unknown rate is
   * not evidence of meeting the bar.
   */
  rateMinMinor: z.coerce.number().int().min(0).optional(),
  rateMaxMinor: z.coerce.number().int().min(0).optional(),
  sort: z
    .enum(['updated_desc', 'created_desc', 'value_desc', 'probability_desc'])
    .default('updated_desc'),
});
export type JobListQuery = z.infer<typeof JobListQuery>;

export const JobList = pageOf(Job);
export type JobList = z.infer<typeof JobList>;

/** GET /api/jobs/funnel - feeds the Command Center pipeline + revenue cockpit. */
export const JobFunnel = z.object({
  stages: z.array(
    z.object({
      stage: JobStage,
      count: z.number().int(),
      valueUsdMinor: z.number().int(),
      weightedValueUsdMinor: z.number().int(),
    }),
  ),
  totalOpportunities: z.number().int(),
  interviewRatePct: z.number(),
  offerRatePct: z.number(),
  weightedPipelineUsdMinor: z.number().int(),
  addedThisWeek: z.number().int(),
  displayCurrency: Currency,
});
export type JobFunnel = z.infer<typeof JobFunnel>;

/** A stage transition, retained so the funnel can report velocity. */
export const JobEvent = z.object({
  id: Uuid,
  jobId: Uuid,
  fromStage: JobStage.nullable(),
  toStage: JobStage,
  note: z.string().max(1000).nullable(),
  occurredAt: IsoDateTime,
});
export type JobEvent = z.infer<typeof JobEvent>;

export const JobStageChange = z.object({
  stage: JobStage,
  note: z.string().max(1000).optional(),
});
export type JobStageChange = z.infer<typeof JobStageChange>;
