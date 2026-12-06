import { z } from 'zod';
import { FinancialYear, IsoDate, IsoDateTime, Paging, Uuid, pageOf } from './common.js';

/**
 * Statutory parameters for the Indian presumptive-taxation path that SoloOps
 * models (Section 44ADA professional, GST LUT zero-rated exports, advance tax
 * under Sections 208/211).
 *
 * These are DEFAULTS, versioned by financial year, and they are deliberately
 * data rather than code so they can be corrected without a redeploy. They are
 * not tax advice and have not been reviewed by a chartered accountant - verify
 * each figure against the current Finance Act before relying on a computation.
 */
export const TaxRuleSet = z.object({
  financialYear: FinancialYear,
  /** 44ADA gross-receipts ceiling, INR minor units. */
  presumptive44adaLimitInrMinor: z.number().int(),
  /** Higher ceiling available when non-digital receipts stay under the cap. */
  presumptive44adaLimitHigherInrMinor: z.number().int(),
  /** Share of receipts that may be in cash to keep the higher ceiling, 0-1. */
  presumptiveCashReceiptsCap: z.number().min(0).max(1),
  /** Fraction of gross receipts deemed to be profit - the "50% rule". */
  presumptiveProfitRate: z.number().min(0).max(1),
  /** GST registration threshold for services, INR minor units. */
  gstServiceThresholdInrMinor: z.number().int(),
  /** Cumulative share of liability due by each advance-tax instalment. */
  advanceTaxSchedule: z.array(
    z.object({
      quarter: z.enum(['Q1', 'Q2', 'Q3', 'Q4']),
      dueOn: IsoDate,
      cumulativeShare: z.number().min(0).max(1),
    }),
  ),
  /** Slab tables for the regime comparison pod. */
  regimes: z.array(
    z.object({
      regime: z.enum(['new', 'old']),
      standardDeductionInrMinor: z.number().int(),
      rebateLimitInrMinor: z.number().int(),
      slabs: z.array(
        z.object({
          upToInrMinor: z.number().int().nullable(),
          ratePct: z.number().min(0).max(100),
        }),
      ),
      surchargeThresholds: z.array(
        z.object({ aboveInrMinor: z.number().int(), ratePct: z.number() }),
      ),
      cessPct: z.number().min(0).max(100),
    }),
  ),
});
export type TaxRuleSet = z.infer<typeof TaxRuleSet>;

export const DeductionCategory = z.enum([
  'cloud_ai_subscriptions',
  'hardware',
  'coworking_internet',
  'professional_fees',
  'travel',
  'training',
  'software_licenses',
  'other',
]);
export type DeductionCategory = z.infer<typeof DeductionCategory>;

/** An actual business expense in the deduction ledger. */
export const Deduction = z.object({
  id: Uuid,
  financialYear: FinancialYear,
  category: DeductionCategory,
  vendor: z.string().max(200),
  description: z.string().max(500).nullable(),
  incurredOn: IsoDate,
  amountInrMinor: z.number().int().min(0),
  /** Share claimable when an item is part personal use, 0-1. */
  claimablePct: z.number().min(0).max(1).default(1),
  gstCreditInrMinor: z.number().int().min(0).nullable(),
  receiptUrl: z.string().url().nullable(),
  createdAt: IsoDateTime,
});
export type Deduction = z.infer<typeof Deduction>;

export const DeductionCreate = Deduction.omit({ id: true, createdAt: true }).partial({
  description: true,
  claimablePct: true,
  gstCreditInrMinor: true,
  receiptUrl: true,
});
export type DeductionCreate = z.infer<typeof DeductionCreate>;

export const DeductionList = pageOf(Deduction);
export type DeductionList = z.infer<typeof DeductionList>;

/** A paid or pending advance-tax instalment. */
export const AdvanceTaxInstalment = z.object({
  quarter: z.enum(['Q1', 'Q2', 'Q3', 'Q4']),
  dueOn: IsoDate,
  cumulativeShare: z.number(),
  /** Liability attributable to this instalment. */
  dueInrMinor: z.number().int(),
  paidInrMinor: z.number().int(),
  shortfallInrMinor: z.number().int(),
  status: z.enum(['paid', 'due_soon', 'overdue', 'upcoming']),
  daysToDue: z.number().int(),
  challanNumber: z.string().max(60).nullable(),
  paidOn: IsoDate.nullable(),
});
export type AdvanceTaxInstalment = z.infer<typeof AdvanceTaxInstalment>;

export const AdvanceTaxPayment = z.object({
  financialYear: FinancialYear,
  quarter: z.enum(['Q1', 'Q2', 'Q3', 'Q4']),
  paidOn: IsoDate,
  amountInrMinor: z.number().int().min(0),
  challanNumber: z.string().max(60),
  bsrCode: z.string().max(20).optional(),
  receiptUrl: z.string().url().optional(),
});
export type AdvanceTaxPayment = z.infer<typeof AdvanceTaxPayment>;

/** One side of the regime arbitrage pod. */
export const RegimeComputation = z.object({
  regime: z.enum(['new', 'old']),
  taxableIncomeInrMinor: z.number().int(),
  taxBeforeCessInrMinor: z.number().int(),
  surchargeInrMinor: z.number().int(),
  cessInrMinor: z.number().int(),
  totalTaxInrMinor: z.number().int(),
  effectiveRatePct: z.number(),
});
export type RegimeComputation = z.infer<typeof RegimeComputation>;

export const TaxQuery = z.object({
  financialYear: FinancialYear.optional(),
  /** Override gross receipts instead of deriving them from paid invoices. */
  grossReceiptsInrMinor: z.coerce.number().int().min(0).optional(),
});
export type TaxQuery = z.infer<typeof TaxQuery>;

/** GET /api/tax - the whole Tax & Compliance Vault screen in one payload. */
export const TaxSnapshot = z.object({
  financialYear: FinancialYear,
  asOf: IsoDateTime,
  /** Sum of INR actually received against invoices in the FY. */
  grossReceiptsInrMinor: z.number().int(),
  /** Receipts source: derived from the ledger, or supplied by the caller. */
  receiptsSource: z.enum(['invoices', 'override']),

  presumptive: z.object({
    limitInrMinor: z.number().int(),
    higherLimitInrMinor: z.number().int(),
    /** Which ceiling currently applies given the cash-receipts test. */
    applicableLimitInrMinor: z.number().int(),
    headroomInrMinor: z.number().int(),
    utilisationPct: z.number(),
    /** Gross receipts * presumptiveProfitRate. */
    deemedProfitInrMinor: z.number().int(),
    profitRate: z.number(),
    breached: z.boolean(),
    /** True when actual expenses exceed the 50% deemed figure, so books may beat 44ADA. */
    actualExpensesBeatPresumptive: z.boolean(),
  }),

  gst: z.object({
    exportTurnoverInrMinor: z.number().int(),
    thresholdInrMinor: z.number().int(),
    utilisationPct: z.number(),
    registrationRequired: z.boolean(),
    lutActive: z.boolean(),
    lutValidTo: IsoDate.nullable(),
    lutReference: z.string().nullable(),
    /** Invoices still awaiting inward remittance proof. */
    pendingFircCount: z.number().int(),
  }),

  advanceTax: z.object({
    estimatedAnnualLiabilityInrMinor: z.number().int(),
    paidToDateInrMinor: z.number().int(),
    /** Money the user has already parked aside for tax. */
    savingsPotInrMinor: z.number().int(),
    setAsidePct: z.number(),
    instalments: z.array(AdvanceTaxInstalment),
    nextDue: AdvanceTaxInstalment.nullable(),
  }),

  regimeComparison: z.object({
    newRegime: RegimeComputation,
    oldRegime: RegimeComputation,
    recommended: z.enum(['new', 'old']),
    savingInrMinor: z.number().int(),
  }),

  deductions: z.object({
    totalClaimableInrMinor: z.number().int(),
    byCategory: z.array(
      z.object({
        category: DeductionCategory,
        amountInrMinor: z.number().int(),
        count: z.number().int(),
      }),
    ),
  }),

  alerts: z.array(
    z.object({
      severity: z.enum(['info', 'warning', 'danger']),
      code: z.string(),
      message: z.string(),
      dueOn: IsoDate.nullable(),
    }),
  ),

  /** Surfaced in the UI so a computed figure is never mistaken for advice. */
  disclaimer: z.string(),
  ruleSetFinancialYear: FinancialYear,
});
export type TaxSnapshot = z.infer<typeof TaxSnapshot>;

export const DeductionListQuery = Paging.extend({
  financialYear: FinancialYear.optional(),
  category: DeductionCategory.optional(),
});
export type DeductionListQuery = z.infer<typeof DeductionListQuery>;
