import { Router } from 'express';
import { z } from 'zod';
import {
  AdvanceTaxPayment,
  DeductionCreate,
  DeductionListQuery,
  TaxQuery,
  TaxRuleSet,
  Uuid,
  type AdvanceTaxInstalment,
  type Deduction,
  type DeductionCategory,
  type TaxSnapshot,
} from '@soloops/shared';
import { query } from '../db/pool.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import {
  UNVERIFIED_DISCLAIMER,
  VERIFIED_DISCLAIMER,
  computeRegime,
  financialYearOf,
  financialYearRange,
  instalmentStatus,
} from '../lib/tax.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';

export const taxRouter = Router();

const IdParam = z.object({ id: Uuid });

async function loadRules(
  fy: string,
): Promise<{ rules: TaxRuleSet; verified: boolean; ruleFy: string }> {
  const { rows } = await query<{ financialYear: string; rules: unknown; verifiedOn: string | null }>(
    `SELECT financial_year AS "financialYear", rules, verified_on AS "verifiedOn"
       FROM tax_rule_sets
      WHERE financial_year <= $1
      ORDER BY financial_year DESC
      LIMIT 1`,
    [fy],
  );
  const row = rows[0];
  if (!row) {
    throw badRequest(
      `no tax rule set on file for ${fy} or earlier; seed one in tax_rule_sets`,
    );
  }
  const parsed = TaxRuleSet.safeParse(row.rules);
  if (!parsed.success) {
    throw badRequest(`tax rule set ${row.financialYear} is malformed`, parsed.error.issues);
  }
  return {
    rules: parsed.data,
    verified: row.verifiedOn !== null,
    ruleFy: row.financialYear,
  };
}

/**
 * GET /api/tax
 *
 * The whole Tax & Compliance Vault screen in one payload: 44ADA headroom, GST
 * LUT status, the four advance-tax instalments, the regime comparison and the
 * deduction ledger roll-up.
 *
 * Gross receipts default to INR actually settled against invoices in the FY -
 * not invoiced totals, since presumptive taxation is receipts-based.
 */
taxRouter.get(
  '/',
  validate({ query: TaxQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, TaxQuery);
    const fy = q.financialYear ?? financialYearOf();
    const { from, to } = financialYearRange(fy);
    const { rules, verified, ruleFy } = await loadRules(fy);

    const [receiptsRes, settingsRes, deductionsRes, advanceRes] = await Promise.all([
      query<{ received: number; exportReceived: number; pendingFirc: number }>(
        `SELECT
           COALESCE(sum(i.settled_inr_minor), 0)::bigint AS received,
           COALESCE(sum(i.settled_inr_minor) FILTER (WHERE c.is_export), 0)::bigint
             AS "exportReceived",
           count(*) FILTER (
             WHERE i.firc_status IN ('pending_inward','inward_received'))::bigint
             AS "pendingFirc"
         FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE i.user_id = $1
          AND i.settled_inr_minor IS NOT NULL
          AND i.paid_on BETWEEN $2 AND $3`,
        [req.userId, from, to],
      ),
      query<{
        lutActive: boolean;
        lutReference: string | null;
        lutValidTo: string | null;
        savingsPot: number;
        cashReceiptsPct: number;
      }>(
        `SELECT lut_active AS "lutActive", lut_reference AS "lutReference",
                lut_valid_to AS "lutValidTo",
                savings_pot_inr_minor AS "savingsPot",
                cash_receipts_pct::float AS "cashReceiptsPct"
           FROM tax_settings WHERE user_id = $1`,
        [req.userId],
      ),
      query<{ category: DeductionCategory; amount: number; count: number }>(
        `SELECT category,
                COALESCE(sum(round(amount_inr_minor * claimable_pct)), 0)::bigint AS amount,
                count(*)::bigint AS count
           FROM deductions WHERE user_id = $1 AND financial_year = $2
          GROUP BY category ORDER BY amount DESC`,
        [req.userId, fy],
      ),
      query<{ quarter: string; paid: number; challan: string | null; paidOn: string | null }>(
        `SELECT quarter,
                COALESCE(sum(amount_inr_minor), 0)::bigint AS paid,
                max(challan_number) AS challan,
                max(paid_on) AS "paidOn"
           FROM advance_tax_payments WHERE user_id = $1 AND financial_year = $2
          GROUP BY quarter`,
        [req.userId, fy],
      ),
    ]);

    const receipts = receiptsRes.rows[0];
    const settings = settingsRes.rows[0];
    const grossReceipts = q.grossReceiptsInrMinor ?? receipts?.received ?? 0;
    const receiptsSource = q.grossReceiptsInrMinor !== undefined ? 'override' : 'invoices';

    // --- Section 44ADA presumptive -------------------------------------
    const cashPct = settings?.cashReceiptsPct ?? 0;
    // The higher ceiling is only available while cash receipts stay under cap.
    const applicableLimit =
      cashPct <= rules.presumptiveCashReceiptsCap
        ? rules.presumptive44adaLimitHigherInrMinor
        : rules.presumptive44adaLimitInrMinor;
    const deemedProfit = Math.round(grossReceipts * rules.presumptiveProfitRate);

    const claimableDeductions = deductionsRes.rows.reduce((n, r) => n + r.amount, 0);
    // If real expenses exceed the deemed 50%, books-based filing may beat 44ADA.
    const actualExpensesBeatPresumptive = claimableDeductions > grossReceipts - deemedProfit;

    // --- Regime comparison ---------------------------------------------
    // Taxable income under presumptive = deemed profit.
    const newRegime = rules.regimes.find((r) => r.regime === 'new');
    const oldRegime = rules.regimes.find((r) => r.regime === 'old');
    if (!newRegime || !oldRegime) throw badRequest('rule set is missing a regime');

    const newComp = computeRegime(deemedProfit, newRegime);
    const oldComp = computeRegime(deemedProfit, oldRegime);
    const recommended =
      newComp.totalTaxInrMinor <= oldComp.totalTaxInrMinor ? 'new' : 'old';
    const liability = Math.min(newComp.totalTaxInrMinor, oldComp.totalTaxInrMinor);

    // --- Advance tax ----------------------------------------------------
    const paidByQuarter = new Map(advanceRes.rows.map((r) => [r.quarter, r]));
    let cumulativePaid = 0;
    let previousShare = 0;

    const instalments: AdvanceTaxInstalment[] = rules.advanceTaxSchedule.map((s) => {
      const paidRow = paidByQuarter.get(s.quarter);
      const paid = paidRow?.paid ?? 0;
      cumulativePaid += paid;

      // Each instalment is the increment over the previous cumulative share.
      const dueThisQuarter = Math.round(liability * (s.cumulativeShare - previousShare));
      previousShare = s.cumulativeShare;

      const { status, daysToDue } = instalmentStatus(s.dueOn, dueThisQuarter, paid);
      return {
        quarter: s.quarter,
        dueOn: s.dueOn,
        cumulativeShare: s.cumulativeShare,
        dueInrMinor: dueThisQuarter,
        paidInrMinor: paid,
        shortfallInrMinor: Math.max(0, dueThisQuarter - paid),
        status,
        daysToDue,
        challanNumber: paidRow?.challan ?? null,
        paidOn: paidRow?.paidOn ?? null,
      };
    });

    const nextDue =
      instalments.find((i) => i.status === 'overdue') ??
      instalments.find((i) => i.status === 'due_soon') ??
      instalments.find((i) => i.status === 'upcoming') ??
      null;

    const savingsPot = settings?.savingsPot ?? 0;

    // --- GST / LUT ------------------------------------------------------
    const exportTurnover = receipts?.exportReceived ?? 0;
    const gstThreshold = rules.gstServiceThresholdInrMinor;

    // --- Alerts ---------------------------------------------------------
    const alerts: TaxSnapshot['alerts'] = [];
    const utilisation = applicableLimit === 0 ? 0 : (grossReceipts / applicableLimit) * 100;

    if (grossReceipts > applicableLimit) {
      alerts.push({
        severity: 'danger',
        code: 'presumptive_limit_breached',
        message: `Gross receipts exceed the Section 44ADA ceiling; presumptive taxation is no longer available for ${fy}.`,
        dueOn: null,
      });
    } else if (utilisation >= 85) {
      alerts.push({
        severity: 'warning',
        code: 'presumptive_limit_near',
        message: `At ${utilisation.toFixed(1)}% of the Section 44ADA ceiling. Further billing this FY may push you out of presumptive taxation.`,
        dueOn: null,
      });
    }

    if (nextDue && nextDue.status === 'overdue' && nextDue.shortfallInrMinor > 0) {
      alerts.push({
        severity: 'danger',
        code: 'advance_tax_overdue',
        message: `${nextDue.quarter} advance tax was due on ${nextDue.dueOn} and is short. Interest under Sections 234B/234C may apply.`,
        dueOn: nextDue.dueOn,
      });
    } else if (nextDue && nextDue.status === 'due_soon') {
      alerts.push({
        severity: 'warning',
        code: 'advance_tax_due_soon',
        message: `${nextDue.quarter} advance tax of the shortfall is due in ${nextDue.daysToDue} days.`,
        dueOn: nextDue.dueOn,
      });
    }

    if (exportTurnover > gstThreshold && !settings?.lutActive) {
      alerts.push({
        severity: 'danger',
        code: 'lut_missing',
        message:
          'Export turnover is past the GST registration threshold with no active LUT on file. Zero-rating cannot be claimed without one.',
        dueOn: null,
      });
    }
    if (settings?.lutValidTo) {
      const daysLeft = Math.ceil((Date.parse(settings.lutValidTo) - Date.now()) / 864e5);
      if (daysLeft <= 45) {
        alerts.push({
          severity: daysLeft < 0 ? 'danger' : 'warning',
          code: 'lut_expiring',
          message:
            daysLeft < 0
              ? `LUT expired on ${settings.lutValidTo}. File a fresh undertaking.`
              : `LUT expires in ${daysLeft} days (${settings.lutValidTo}).`,
          dueOn: settings.lutValidTo,
        });
      }
    }
    if ((receipts?.pendingFirc ?? 0) > 0) {
      alerts.push({
        severity: 'info',
        code: 'firc_pending',
        message: `${receipts?.pendingFirc} settled invoice(s) still lack inward-remittance proof.`,
        dueOn: null,
      });
    }
    if (actualExpensesBeatPresumptive) {
      alerts.push({
        severity: 'info',
        code: 'books_may_beat_presumptive',
        message:
          'Logged expenses exceed the 50% deemed figure. Filing on actual books may lower your liability - worth checking with your CA.',
        dueOn: null,
      });
    }

    const payload: TaxSnapshot = {
      financialYear: fy,
      asOf: new Date().toISOString(),
      grossReceiptsInrMinor: grossReceipts,
      receiptsSource,

      presumptive: {
        limitInrMinor: rules.presumptive44adaLimitInrMinor,
        higherLimitInrMinor: rules.presumptive44adaLimitHigherInrMinor,
        applicableLimitInrMinor: applicableLimit,
        headroomInrMinor: Math.max(0, applicableLimit - grossReceipts),
        utilisationPct: Math.round(utilisation * 10) / 10,
        deemedProfitInrMinor: deemedProfit,
        profitRate: rules.presumptiveProfitRate,
        breached: grossReceipts > applicableLimit,
        actualExpensesBeatPresumptive,
      },

      gst: {
        exportTurnoverInrMinor: exportTurnover,
        thresholdInrMinor: gstThreshold,
        utilisationPct:
          gstThreshold === 0 ? 0 : Math.round((exportTurnover / gstThreshold) * 1000) / 10,
        registrationRequired: exportTurnover > gstThreshold,
        lutActive: settings?.lutActive ?? false,
        lutValidTo: settings?.lutValidTo ?? null,
        lutReference: settings?.lutReference ?? null,
        pendingFircCount: receipts?.pendingFirc ?? 0,
      },

      advanceTax: {
        estimatedAnnualLiabilityInrMinor: liability,
        paidToDateInrMinor: cumulativePaid,
        savingsPotInrMinor: savingsPot,
        setAsidePct:
          liability === 0 ? 100 : Math.min(100, Math.round(((savingsPot + cumulativePaid) / liability) * 1000) / 10),
        instalments,
        nextDue,
      },

      regimeComparison: {
        newRegime: newComp,
        oldRegime: oldComp,
        recommended,
        savingInrMinor: Math.abs(newComp.totalTaxInrMinor - oldComp.totalTaxInrMinor),
      },

      deductions: {
        totalClaimableInrMinor: claimableDeductions,
        byCategory: deductionsRes.rows.map((r) => ({
          category: r.category,
          amountInrMinor: r.amount,
          count: r.count,
        })),
      },

      alerts,
      disclaimer: verified ? VERIFIED_DISCLAIMER : UNVERIFIED_DISCLAIMER,
      ruleSetFinancialYear: ruleFy,
    };

    res.json(payload);
  }),
);

const DEDUCTION_SELECT = `
  id, financial_year AS "financialYear", category, vendor, description,
  incurred_on AS "incurredOn", amount_inr_minor AS "amountInrMinor",
  claimable_pct::float AS "claimablePct",
  gst_credit_inr_minor AS "gstCreditInrMinor", receipt_url AS "receiptUrl",
  created_at AS "createdAt"
`;

// GET /api/tax/deductions
taxRouter.get(
  '/deductions',
  validate({ query: DeductionListQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, DeductionListQuery);
    const fy = q.financialYear ?? financialYearOf();
    const params: unknown[] = [req.userId, fy];
    const categoryFilter = q.category ? ` AND category = $${params.push(q.category)}` : '';

    const { rows } = await query<Deduction>(
      `SELECT ${DEDUCTION_SELECT} FROM deductions
        WHERE user_id = $1 AND financial_year = $2 ${categoryFilter}
        ORDER BY incurred_on DESC
        LIMIT $${params.push(q.limit)} OFFSET $${params.push(q.offset)}`,
      params,
    );
    const { rows: count } = await query<{ total: number }>(
      `SELECT count(*)::bigint AS total FROM deductions
        WHERE user_id = $1 AND financial_year = $2 ${categoryFilter}`,
      params.slice(0, params.length - 2),
    );

    res.json({
      items: rows,
      total: count[0]?.total ?? 0,
      limit: q.limit,
      offset: q.offset,
    });
  }),
);

// POST /api/tax/deductions
taxRouter.post(
  '/deductions',
  validate({ body: DeductionCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, DeductionCreate);
    const { rows } = await query<Deduction>(
      `INSERT INTO deductions
         (user_id, financial_year, category, vendor, description, incurred_on,
          amount_inr_minor, claimable_pct, gst_credit_inr_minor, receipt_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,1),$9,$10)
       RETURNING ${DEDUCTION_SELECT}`,
      [
        req.userId,
        b.financialYear,
        b.category,
        b.vendor,
        b.description ?? null,
        b.incurredOn,
        b.amountInrMinor,
        b.claimablePct ?? null,
        b.gstCreditInrMinor ?? null,
        b.receiptUrl ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

// DELETE /api/tax/deductions/:id
taxRouter.delete(
  '/deductions/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rowCount } = await query('DELETE FROM deductions WHERE id = $1 AND user_id = $2', [
      id,
      req.userId,
    ]);
    if (!rowCount) throw notFound('deduction');
    res.status(204).end();
  }),
);

/** POST /api/tax/advance-tax - record a paid challan. */
taxRouter.post(
  '/advance-tax',
  validate({ body: AdvanceTaxPayment }),
  asyncRoute(async (req, res) => {
    const b = body(req, AdvanceTaxPayment);
    const { rows } = await query(
      // Upsert, which is what the table's own constraint comment intends: "a
      // top-up replaces the row". A plain INSERT meant re-recording a challan
      // -- correcting a typo in the amount, say -- failed with a raw
      // `advance_tax_unique` constraint name shown to the user.
      `INSERT INTO advance_tax_payments
         (user_id, financial_year, quarter, paid_on, amount_inr_minor,
          challan_number, bsr_code, receipt_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (user_id, financial_year, quarter, challan_number) DO UPDATE
         SET paid_on = EXCLUDED.paid_on,
             amount_inr_minor = EXCLUDED.amount_inr_minor,
             bsr_code = COALESCE(EXCLUDED.bsr_code, advance_tax_payments.bsr_code),
             receipt_url = COALESCE(EXCLUDED.receipt_url, advance_tax_payments.receipt_url)
       RETURNING id, financial_year AS "financialYear", quarter, paid_on AS "paidOn",
                 amount_inr_minor AS "amountInrMinor", challan_number AS "challanNumber",
                 bsr_code AS "bsrCode", receipt_url AS "receiptUrl"`,
      [
        req.userId,
        b.financialYear,
        b.quarter,
        b.paidOn,
        b.amountInrMinor,
        b.challanNumber,
        b.bsrCode ?? null,
        b.receiptUrl ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

/** PUT /api/tax/settings - LUT details, savings pot, cash-receipts share. */
const TaxSettingsUpsert = z.object({
  financialYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  lutActive: z.boolean().optional(),
  lutReference: z.string().max(60).nullable().optional(),
  lutValidFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  lutValidTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  gstin: z.string().max(20).nullable().optional(),
  savingsPotInrMinor: z.number().int().min(0).optional(),
  preferredRegime: z.enum(['new', 'old']).nullable().optional(),
  cashReceiptsPct: z.number().min(0).max(1).optional(),
});

taxRouter.put(
  '/settings',
  validate({ body: TaxSettingsUpsert }),
  asyncRoute(async (req, res) => {
    const b = body(req, TaxSettingsUpsert);
    const fy = b.financialYear ?? financialYearOf();

    const { rows } = await query(
      `INSERT INTO tax_settings
         (user_id, financial_year, lut_active, lut_reference, lut_valid_from,
          lut_valid_to, gstin, savings_pot_inr_minor, preferred_regime, cash_receipts_pct)
       VALUES ($1,$2,COALESCE($3,FALSE),$4,$5,$6,$7,COALESCE($8,0),$9,COALESCE($10,0))
       ON CONFLICT (user_id) DO UPDATE SET
         financial_year = EXCLUDED.financial_year,
         -- COALESCE against the existing row so a partial PUT is not destructive.
         lut_active     = COALESCE($3, tax_settings.lut_active),
         lut_reference  = COALESCE($4, tax_settings.lut_reference),
         lut_valid_from = COALESCE($5, tax_settings.lut_valid_from),
         lut_valid_to   = COALESCE($6, tax_settings.lut_valid_to),
         gstin          = COALESCE($7, tax_settings.gstin),
         savings_pot_inr_minor = COALESCE($8, tax_settings.savings_pot_inr_minor),
         preferred_regime      = COALESCE($9, tax_settings.preferred_regime),
         cash_receipts_pct     = COALESCE($10, tax_settings.cash_receipts_pct)
       RETURNING financial_year AS "financialYear", lut_active AS "lutActive",
                 lut_reference AS "lutReference", lut_valid_from AS "lutValidFrom",
                 lut_valid_to AS "lutValidTo", gstin,
                 savings_pot_inr_minor AS "savingsPotInrMinor",
                 preferred_regime AS "preferredRegime",
                 cash_receipts_pct::float AS "cashReceiptsPct"`,
      [
        req.userId,
        fy,
        b.lutActive ?? null,
        b.lutReference ?? null,
        b.lutValidFrom ?? null,
        b.lutValidTo ?? null,
        b.gstin ?? null,
        b.savingsPotInrMinor ?? null,
        b.preferredRegime ?? null,
        b.cashReceiptsPct ?? null,
      ],
    );
    res.json(rows[0]);
  }),
);
