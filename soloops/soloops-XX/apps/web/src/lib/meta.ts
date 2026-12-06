import type { DeductionCategory, FircStatus, InvoiceStatus, JobStage, PlannerCategory } from '@soloops/shared';
import type { Tone } from '../ui/kit';

export const CATEGORY: Record<PlannerCategory, { label: string; tone: Tone; border: string; dot: string }> = {
  job_hunt: { label: 'Job Hunt', tone: 'brand', border: 'border-l-indigo-500', dot: 'bg-indigo-500' },
  client_delivery: { label: 'Client Delivery', tone: 'good', border: 'border-l-emerald-600', dot: 'bg-emerald-600' },
  interview_prep: { label: 'Interview Prep', tone: 'info', border: 'border-l-sky-500', dot: 'bg-sky-500' },
  admin_tax: { label: 'Admin / Tax', tone: 'muted', border: 'border-l-slate-500', dot: 'bg-slate-500' },
};
export const CATEGORIES = Object.keys(CATEGORY) as PlannerCategory[];

export const STAGE: Record<JobStage, { label: string; short: string; tone: Tone }> = {
  sourced: { label: 'Wishlist', short: 'Wish', tone: 'muted' },
  cv_tailored: { label: 'CV Tailored', short: 'Tailor', tone: 'info' },
  applied: { label: 'Applied', short: 'Sent', tone: 'brand' },
  screening: { label: 'Screening', short: 'Screen', tone: 'brand' },
  interviewing: { label: 'Interviewing', short: 'Loop', tone: 'warn' },
  offer: { label: 'Offer', short: 'Offer', tone: 'good' },
  contracted: { label: 'Won / Active', short: 'Won', tone: 'good' },
  rejected: { label: 'Rejected', short: 'Lost', tone: 'bad' },
  withdrawn: { label: 'Withdrawn', short: 'Out', tone: 'muted' },
};
export const STAGES = Object.keys(STAGE) as JobStage[];

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'muted' },
  sent: { label: 'Sent', tone: 'brand' },
  viewed: { label: 'Viewed', tone: 'info' },
  partially_paid: { label: 'Part paid', tone: 'warn' },
  paid: { label: 'Paid', tone: 'good' },
  overdue: { label: 'Overdue', tone: 'bad' },
  void: { label: 'Void', tone: 'muted' },
};

export const FIRC: Record<FircStatus, { label: string; tone: Tone }> = {
  not_applicable: { label: 'Domestic', tone: 'muted' },
  pending_inward: { label: 'Pending inward', tone: 'warn' },
  inward_received: { label: 'Inward received', tone: 'info' },
  firc_issued: { label: 'FIRC issued', tone: 'good' },
};

export const DEDUCTION: Record<DeductionCategory, string> = {
  cloud_ai_subscriptions: 'Cloud, LLMs & Dev tools',
  hardware: 'Hardware & Workstation',
  coworking_internet: 'Coworking & Internet',
  professional_fees: 'Professional fees (CA etc.)',
  travel: 'Travel',
  training: 'Training & Certifications',
  software_licenses: 'Software licences',
  other: 'Other',
};
export const DEDUCTION_CATEGORIES = Object.keys(DEDUCTION) as DeductionCategory[];

export const CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'AED', 'SGD'] as const;
