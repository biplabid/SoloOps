import { z } from 'zod';
import { Currency, IsoDate, IsoDateTime, Money, Paging, Uuid, pageOf } from './common.js';

export const Client = z.object({
  id: Uuid,
  name: z.string().min(1).max(200),
  legalName: z.string().max(200).nullable(),
  countryCode: z.string().length(2),
  /** Export invoices to non-resident clients are zero-rated under LUT. */
  isExport: z.boolean(),
  currency: Currency,
  email: z.string().email().nullable(),
  addressLines: z.array(z.string().max(200)).default([]),
  taxId: z.string().max(60).nullable(),
  defaultRate: Money.nullable(),
  createdAt: IsoDateTime,
});
export type Client = z.infer<typeof Client>;

export const ClientCreate = Client.omit({ id: true, createdAt: true }).partial({
  legalName: true,
  isExport: true,
  email: true,
  addressLines: true,
  taxId: true,
  defaultRate: true,
});
export type ClientCreate = z.infer<typeof ClientCreate>;

/** The ledger's Billing Type column. */
export const BillingType = z.enum(['retainer', 'hourly', 'milestone']);
export type BillingType = z.infer<typeof BillingType>;

export const InvoiceStatus = z.enum([
  'draft',
  'sent',
  'viewed',
  'partially_paid',
  'paid',
  'overdue',
  'void',
]);
export type InvoiceStatus = z.infer<typeof InvoiceStatus>;

/** Inward-remittance compliance state shown as a chip on the ledger row. */
export const FircStatus = z.enum(['not_applicable', 'pending_inward', 'inward_received', 'firc_issued']);
export type FircStatus = z.infer<typeof FircStatus>;

export const InvoiceLineItem = z.object({
  id: Uuid.optional(),
  description: z.string().min(1).max(500),
  quantity: z.number().positive(),
  unit: z.enum(['hour', 'day', 'month', 'item']).default('hour'),
  /** Unit price in the invoice currency, minor units. */
  unitPriceMinor: z.number().int().min(0),
  amountMinor: z.number().int().min(0).optional(),
  timeBlockIds: z.array(Uuid).default([]),
});
export type InvoiceLineItem = z.infer<typeof InvoiceLineItem>;

/** Correspondent-bank routing shown in the invoice slide-over. */
export const WireRouting = z.object({
  beneficiaryBank: z.string().max(200).nullable(),
  swiftCode: z.string().max(20).nullable(),
  correspondentBank: z.string().max(200).nullable(),
  accountLast4: z.string().length(4).nullable(),
  purposeCode: z.string().max(20).nullable(),
});
export type WireRouting = z.infer<typeof WireRouting>;

export const Invoice = z.object({
  id: Uuid,
  /** Human invoice code, e.g. INV-2026-018. Unique per user. */
  number: z.string().min(1).max(40),
  clientId: Uuid,
  client: Client.pick({ id: true, name: true, countryCode: true, isExport: true }).optional(),
  status: InvoiceStatus,
  billingType: BillingType,
  issuedOn: IsoDate,
  dueOn: IsoDate,
  currency: Currency,
  lineItems: z.array(InvoiceLineItem).min(1),
  subtotalMinor: z.number().int().min(0),
  /** Zero-rated for LUT exports; otherwise GST / VAT as applicable. */
  taxRatePct: z.number().min(0).max(100),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  /** FX rate captured at issue, invoice currency -> INR. */
  fxRateToInr: z.number().positive().nullable(),
  /** INR equivalent actually credited, which is what the tax module uses. */
  settledInrMinor: z.number().int().min(0).nullable(),
  /** settledInr minus (total * rateAtIssue) - the realised FX gain metric. */
  fxGainInrMinor: z.number().int().nullable(),
  paidOn: IsoDate.nullable(),
  fircStatus: FircStatus,
  fircReference: z.string().max(60).nullable(),
  wireRouting: WireRouting.nullable(),
  notes: z.string().max(2000).nullable(),
  jobId: Uuid.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Invoice = z.infer<typeof Invoice>;

export const InvoiceCreate = Invoice.omit({
  id: true,
  client: true,
  subtotalMinor: true,
  taxMinor: true,
  totalMinor: true,
  fxGainInrMinor: true,
  createdAt: true,
  updatedAt: true,
})
  .partial({
    number: true,
    status: true,
    billingType: true,
    taxRatePct: true,
    fxRateToInr: true,
    settledInrMinor: true,
    paidOn: true,
    fircStatus: true,
    fircReference: true,
    wireRouting: true,
    notes: true,
    jobId: true,
  })
  .extend({
    /** Build line items from tracked billable blocks instead of passing them. */
    fromTimeBlockIds: z.array(Uuid).max(500).optional(),
  });
export type InvoiceCreate = z.infer<typeof InvoiceCreate>;

export const InvoiceUpdate = InvoiceCreate.partial();
export type InvoiceUpdate = z.infer<typeof InvoiceUpdate>;

/** POST /api/invoices/:id/payment - records settlement and FX realisation. */
export const InvoicePayment = z.object({
  paidOn: IsoDate,
  /** What actually landed in the bank, in INR minor units. */
  settledInrMinor: z.number().int().min(0),
  fxRateToInr: z.number().positive().optional(),
  fircStatus: FircStatus.optional(),
  fircReference: z.string().max(60).optional(),
  note: z.string().max(500).optional(),
});
export type InvoicePayment = z.infer<typeof InvoicePayment>;

export const InvoiceListQuery = Paging.extend({
  status: InvoiceStatus.optional(),
  clientId: Uuid.optional(),
  fircStatus: FircStatus.optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  q: z.string().max(160).optional(),
  sort: z.enum(['issued_desc', 'due_asc', 'total_desc']).default('issued_desc'),
});
export type InvoiceListQuery = z.infer<typeof InvoiceListQuery>;

export const InvoiceList = pageOf(Invoice);
export type InvoiceList = z.infer<typeof InvoiceList>;

/** GET /api/invoices/summary - the horizontal metric strip on the Finance screen. */
export const InvoiceSummary = z.object({
  periodFrom: IsoDate,
  periodTo: IsoDate,
  totalBilledMinor: z.number().int(),
  billedCurrency: Currency,
  collectedInrMinor: z.number().int(),
  outstandingMinor: z.number().int(),
  overdueMinor: z.number().int(),
  overdueCount: z.number().int(),
  realisedFxGainInrMinor: z.number().int(),
  pendingFircCount: z.number().int(),
  /** Stage counts for the mini pipeline stepper: draft -> sent -> paid -> FIRC. */
  pipeline: z.array(z.object({ stage: z.string(), count: z.number().int() })),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummary>;

/** GET /api/invoices/fx - live USD/INR style rate for the header currency pill. */
export const FxRate = z.object({
  base: Currency,
  quote: Currency,
  rate: z.number().positive(),
  asOf: IsoDateTime,
  source: z.string(),
  stale: z.boolean(),
});
export type FxRate = z.infer<typeof FxRate>;
