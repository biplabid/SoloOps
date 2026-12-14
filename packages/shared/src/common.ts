import { z } from 'zod';

/** Money is stored as integer minor units to keep FX maths exact. */
export const Currency = z.enum(['USD', 'INR', 'EUR', 'GBP', 'AED', 'SGD']);
export type Currency = z.infer<typeof Currency>;

export const Money = z.object({
  /** Integer minor units (cents / paise). Never a float. */
  minor: z.number().int(),
  currency: Currency,
});
export type Money = z.infer<typeof Money>;

export const Uuid = z.string().uuid();
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const IsoDateTime = z.string().datetime({ offset: true });

export const Paging = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type Paging = z.infer<typeof Paging>;

export function pageOf<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
  });
}

/** Uniform error envelope returned by every endpoint on a non-2xx. */
export const ApiError = z.object({
  error: z.object({
    code: z.enum([
      'bad_request',
      'validation_failed',
      'unauthorized',
      'not_found',
      'conflict',
      'rate_limited',
      'upstream_unavailable',
      'internal',
    ]),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiError>;

/** Indian FY label, e.g. "2026-27". Tax rules are FY-scoped. */
export const FinancialYear = z.string().regex(/^\d{4}-\d{2}$/, 'expected FY like 2026-27');
export type FinancialYear = z.infer<typeof FinancialYear>;

/** GET /api/me - the signed-in owner, for the header's user menu. */
export const Me = z.object({
  name: z.string(),
  email: z.string().nullable(),
  /** `google_iap` when the request came through IAP's Google sign-in. */
  signedInVia: z.enum(['google_iap', 'none']),
  timezone: z.string().nullable(),
  homeCurrency: z.string().nullable(),
  billingCurrency: z.string().nullable(),
});
export type Me = z.infer<typeof Me>;
