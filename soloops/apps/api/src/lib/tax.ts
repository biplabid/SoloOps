/**
 * Tax computation for the Tax & Compliance Vault screen.
 *
 * !! NOT TAX ADVICE !!
 * The slabs, thresholds and instalment shares come from the tax_rule_sets
 * table (see db/migrations/002_tax_rules.sql), which ships UNVERIFIED defaults.
 * Everything here is arithmetic over those parameters. A snapshot returned
 * while the rule set is unverified carries a disclaimer saying so, and the
 * screen renders it. Have a chartered accountant check the figures and set
 * verified_by/verified_on before anyone files on this.
 *
 * All money is INR minor units (paise), integer throughout.
 */
import type { RegimeComputation, TaxRuleSet } from '@soloops/shared';

/** The FY label containing a date, Indian FY running April to March. */
export function financialYearOf(date = new Date()): string {
  const y = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 3 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/** First and last day of an FY label like "2026-27". */
export function financialYearRange(fy: string): { from: string; to: string } {
  const startYear = Number(fy.slice(0, 4));
  return { from: `${startYear}-04-01`, to: `${startYear + 1}-03-31` };
}

type Regime = TaxRuleSet['regimes'][number];

/**
 * Slab tax on a taxable income.
 *
 * Slabs are cumulative upper bounds: each band is taxed at its own rate on the
 * portion of income falling inside it. A null `upToInrMinor` is the top band.
 */
function slabTax(taxableMinor: number, regime: Regime): number {
  let tax = 0;
  let floor = 0;
  for (const slab of regime.slabs) {
    const ceiling = slab.upToInrMinor ?? Number.POSITIVE_INFINITY;
    const inBand = Math.min(taxableMinor, ceiling) - floor;
    if (inBand <= 0) break;
    tax += (inBand * slab.ratePct) / 100;
    floor = ceiling;
    if (taxableMinor <= ceiling) break;
  }
  return Math.round(tax);
}

/** Highest surcharge rate whose threshold the income exceeds. */
function surchargeRate(taxableMinor: number, regime: Regime): number {
  let rate = 0;
  for (const t of regime.surchargeThresholds) {
    if (taxableMinor > t.aboveInrMinor) rate = Math.max(rate, t.ratePct);
  }
  return rate;
}

export function computeRegime(taxableMinor: number, regime: Regime): RegimeComputation {
  const afterDeduction = Math.max(0, taxableMinor - regime.standardDeductionInrMinor);

  let base = slabTax(afterDeduction, regime);

  // Section 87A style rebate: below the limit the liability is extinguished.
  if (afterDeduction <= regime.rebateLimitInrMinor) base = 0;

  const surcharge = Math.round((base * surchargeRate(afterDeduction, regime)) / 100);
  const cess = Math.round(((base + surcharge) * regime.cessPct) / 100);
  const total = base + surcharge + cess;

  return {
    regime: regime.regime,
    taxableIncomeInrMinor: afterDeduction,
    taxBeforeCessInrMinor: base,
    surchargeInrMinor: surcharge,
    cessInrMinor: cess,
    totalTaxInrMinor: total,
    effectiveRatePct:
      afterDeduction === 0 ? 0 : Math.round((total / afterDeduction) * 10000) / 100,
  };
}

/**
 * Status of one advance-tax instalment.
 *
 * `due_soon` is the 30-day window before the date, which is what drives the
 * amber countdown chip on the Command Center.
 */
export function instalmentStatus(
  dueOn: string,
  dueMinor: number,
  paidMinor: number,
  today = new Date(),
): { status: 'paid' | 'due_soon' | 'overdue' | 'upcoming'; daysToDue: number } {
  const days = Math.ceil((Date.parse(`${dueOn}T00:00:00Z`) - today.getTime()) / 864e5);

  // Nothing owed settles the instalment regardless of the date. Without this,
  // a user whose income falls under the rebate limit (liability zero) would
  // see every past quarter reported as overdue.
  if (dueMinor <= 0) return { status: 'paid', daysToDue: days };

  if (paidMinor >= dueMinor) return { status: 'paid', daysToDue: days };
  if (days < 0) return { status: 'overdue', daysToDue: days };
  if (days <= 30) return { status: 'due_soon', daysToDue: days };
  return { status: 'upcoming', daysToDue: days };
}

export const UNVERIFIED_DISCLAIMER =
  'Computed from unverified statutory defaults. These figures are an estimate ' +
  'for planning only, not tax advice, and have not been reviewed by a chartered ' +
  'accountant. Verify against the current Finance Act before filing or paying.';

export const VERIFIED_DISCLAIMER =
  'Estimate for planning only, not tax advice. Confirm the final computation ' +
  'with your chartered accountant before filing.';
