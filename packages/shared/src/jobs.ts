import { z } from 'zod';
import { Currency, IsoDate, IsoDateTime, Money, Paging, Uuid, pageOf } from './common.js';

/** Opportunity CRM stages, in funnel order - drives the Command Center funnel. */
export const JobStage = z.enum([
  'sourced',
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
  'applied',
  'screening',
  'interviewing',
  'offer',
  'contracted',
];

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
  /** Quoted or offered rate. Read together with ratePeriod. */
  rate: Money.nullable(),
  ratePeriod: RatePeriod.nullable(),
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
  rate: true,
  ratePeriod: true,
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
