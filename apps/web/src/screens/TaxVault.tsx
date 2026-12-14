import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  API_ROUTES,
  type AdvanceTaxInstalment,
  type DeductionList,
  type TaxSnapshot,
} from '@soloops/shared';
import { ComplianceMeter } from '../components/domain/metrics.tsx';
import { NewDeductionSheet, RecordChallanSheet } from '../components/domain/tax-actions.tsx';
import {
  Badge,
  Button,
  Card,
  Caption,
  DetailRow,
  EmptyState,
  ErrorState,
  Icon,
  ProgressMeter,
  SectionHeader,
  Skeleton,
  cx,
  type Semantic,
} from '../components/ui/index.tsx';
import { ApiRequestError, api } from '../lib/api.ts';
import { daysUntil, inrShort, label, percent, shortDate } from '../lib/format.ts';

const INSTALMENT_TONE: Record<AdvanceTaxInstalment['status'], Semantic> = {
  paid: 'success',
  due_soon: 'warning',
  overdue: 'danger',
  upcoming: 'neutral',
};

/**
 * Tax & Compliance Vault.
 *
 * Every figure here is computed server-side from the versioned rule set, and
 * the disclaimer the API returns is rendered verbatim - the numbers are a
 * planning estimate, not advice, and the screen says so rather than implying
 * otherwise.
 */
export function TaxVault() {
  const [challanOpen, setChallanOpen] = useState(false);
  const [deductionOpen, setDeductionOpen] = useState(false);

  const taxQuery = useQuery({
    queryKey: ['tax', 'snapshot'],
    queryFn: () => api.get<TaxSnapshot>(API_ROUTES.tax),
  });

  const deductionsQuery = useQuery({
    queryKey: ['tax', 'deductions'],
    queryFn: () => api.get<DeductionList>(`${API_ROUTES.tax}/deductions`, { limit: 50 }),
  });

  if (taxQuery.isPending) {
    return (
      <div className="space-y-space-md">
        <Skeleton className="h-32" />
        <Skeleton className="h-40" />
        <Skeleton className="h-48" />
      </div>
    );
  }

  if (taxQuery.isError) {
    return (
      <ErrorState
        message={
          taxQuery.error instanceof ApiRequestError
            ? taxQuery.error.message
            : 'Could not load the tax snapshot.'
        }
        requestId={taxQuery.error instanceof ApiRequestError ? taxQuery.error.requestId : undefined}
        onRetry={() => void taxQuery.refetch()}
      />
    );
  }

  const tax = taxQuery.data;
  if (!tax) return null;

  return (
    <div className="flex flex-col gap-space-md">
      <div className="flex items-center justify-between gap-space-sm">
        <div className="flex items-center gap-space-xs min-w-0">
          <Link
            to="/finance"
            className="flex items-center justify-center w-8 h-8 rounded-lg bg-surface-container text-on-surface-variant shrink-0 hover:text-on-surface transition-colors"
            aria-label="Back to invoicing"
          >
            <Icon name="arrow_back" size={16} />
          </Link>
          <div className="min-w-0">
            <h1 className="font-headline-lg text-headline-lg text-on-surface truncate">
              Tax & Compliance
            </h1>
            <Caption>FY {tax.financialYear}</Caption>
          </div>
        </div>
        <Badge tone={tax.receiptsSource === 'invoices' ? 'neutral' : 'warning'} className="shrink-0">
          {tax.receiptsSource === 'invoices' ? 'From ledger' : 'Override'}
        </Badge>
      </div>

      {/* Alerts */}
      {tax.alerts.length > 0 ? (
        <div className="space-y-space-sm">
          {tax.alerts.map((alert) => (
            <div
              key={alert.code}
              className={cx(
                'flex items-start gap-space-sm rounded-xl p-space-md',
                alert.severity === 'danger'
                  ? 'bg-danger-subtle text-danger-fg'
                  : alert.severity === 'warning'
                    ? 'bg-warning-subtle text-warning-fg'
                    : 'bg-info-subtle text-info-fg',
              )}
            >
              <Icon
                name={
                  alert.severity === 'danger'
                    ? 'error'
                    : alert.severity === 'warning'
                      ? 'warning'
                      : 'info'
                }
                size={18}
                className="shrink-0 mt-0.5"
              />
              <div className="min-w-0">
                <p className="font-body-md text-body-md">{alert.message}</p>
                {alert.dueOn ? (
                  <p className="font-label-mono-xs text-label-mono-xs opacity-80 mt-0.5">
                    {shortDate(alert.dueOn)} {'·'} {daysUntil(alert.dueOn)}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* 44ADA ceiling */}
      <Card className="space-y-space-md">
        <SectionHeader title="Section 44ADA" meta="Presumptive professional income" />
        <ComplianceMeter
          caption="Gross receipts"
          used={tax.grossReceiptsInrMinor}
          limit={tax.presumptive.applicableLimitInrMinor}
          formatValue={inrShort}
          markerAt={tax.presumptive.limitInrMinor}
          markerLabel={`Lower ceiling ${inrShort(tax.presumptive.limitInrMinor)}`}
        />
        <div className="bg-surface-container-low rounded-xl p-space-md">
          <DetailRow
            label={`Deemed profit (${Math.round(tax.presumptive.profitRate * 100)}% rule)`}
            value={inrShort(tax.presumptive.deemedProfitInrMinor)}
          />
          <DetailRow label="Headroom" value={inrShort(tax.presumptive.headroomInrMinor)} />
          <DetailRow label="Utilisation" value={percent(tax.presumptive.utilisationPct)} />
        </div>
        {tax.presumptive.actualExpensesBeatPresumptive ? (
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Your logged expenses exceed the deemed 50%, so filing on actual books may lower the
            liability. Worth raising with your CA.
          </p>
        ) : null}
      </Card>

      {/* GST / LUT + regime arbitrage */}
      <div className="grid md:grid-cols-2 gap-space-md">
        <Card className="space-y-space-sm">
          <SectionHeader title="GST & LUT" />
          <ComplianceMeter
            caption="Export turnover"
            used={tax.gst.exportTurnoverInrMinor}
            limit={tax.gst.thresholdInrMinor}
            formatValue={inrShort}
            tone={tax.gst.registrationRequired && !tax.gst.lutActive ? 'danger' : undefined}
          />
          <div className="bg-surface-container-low rounded-xl p-space-md">
            <DetailRow
              label="LUT"
              value={
                tax.gst.lutActive ? (
                  <span className="text-success-fg">Active</span>
                ) : (
                  <span className="text-danger-fg">Not on file</span>
                )
              }
            />
            <DetailRow label="Reference" value={tax.gst.lutReference ?? '—'} />
            <DetailRow label="Valid to" value={shortDate(tax.gst.lutValidTo)} />
            <DetailRow label="FIRC pending" value={String(tax.gst.pendingFircCount)} />
          </div>
        </Card>

        <Card className="space-y-space-sm">
          <SectionHeader title="Regime arbitrage" />
          <div className="grid grid-cols-2 gap-space-sm">
            {(['new', 'old'] as const).map((which) => {
              const comp =
                which === 'new' ? tax.regimeComparison.newRegime : tax.regimeComparison.oldRegime;
              const recommended = tax.regimeComparison.recommended === which;
              return (
                <div
                  key={which}
                  className={cx(
                    'rounded-xl p-space-md',
                    recommended
                      ? 'bg-success-subtle ring-1 ring-success/30'
                      : 'bg-surface-container-low',
                  )}
                >
                  <div className="flex items-center justify-between gap-space-xs">
                    <Caption>{label(which)} regime</Caption>
                    {recommended ? <Badge tone="success">Best</Badge> : null}
                  </div>
                  <div className="font-metric-display-mobile text-metric-display-mobile text-on-surface tnum mt-0.5">
                    {inrShort(comp.totalTaxInrMinor)}
                  </div>
                  <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
                    {percent(comp.effectiveRatePct)} effective
                  </div>
                </div>
              );
            })}
          </div>
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Choosing the {tax.regimeComparison.recommended} regime saves{' '}
            {inrShort(tax.regimeComparison.savingInrMinor)} on the deemed profit.
          </p>
        </Card>
      </div>

      {/* Advance tax */}
      <Card className="space-y-space-md">
        <SectionHeader
          title="Advance tax"
          meta="Sections 208 / 211"
          action={
            <div className="flex items-center gap-1.5">
              <Button icon="upload_file" onClick={() => setChallanOpen(true)}>
                Record challan
              </Button>
              <Badge
                tone={tax.advanceTax.setAsidePct >= 80 ? 'success' : 'warning'}
              >
                {percent(tax.advanceTax.setAsidePct, 0)} set aside
              </Badge>
            </div>
          }
        />

        <div className="bg-surface-container-low rounded-xl p-space-md space-y-space-sm">
          <DetailRow
            label="Estimated annual liability"
            value={inrShort(tax.advanceTax.estimatedAnnualLiabilityInrMinor)}
          />
          <DetailRow label="Paid to date" value={inrShort(tax.advanceTax.paidToDateInrMinor)} />
          <DetailRow label="Savings pot" value={inrShort(tax.advanceTax.savingsPotInrMinor)} />
          <ProgressMeter
            value={tax.advanceTax.paidToDateInrMinor + tax.advanceTax.savingsPotInrMinor}
            max={Math.max(1, tax.advanceTax.estimatedAnnualLiabilityInrMinor)}
            tone={tax.advanceTax.setAsidePct >= 80 ? 'success' : 'warning'}
          />
        </div>

        <div className="space-y-space-sm">
          {tax.advanceTax.instalments.map((instalment) => (
            <div
              key={instalment.quarter}
              className={cx(
                'flex items-center gap-space-sm rounded-xl p-space-md border-l-4',
                instalment.status === 'paid'
                  ? 'bg-success-subtle border-l-success'
                  : instalment.status === 'overdue'
                    ? 'bg-danger-subtle border-l-danger'
                    : instalment.status === 'due_soon'
                      ? 'bg-warning-subtle border-l-warning'
                      : 'bg-surface-container-low border-l-outline-variant',
              )}
            >
              <div className="w-10 shrink-0">
                <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface">
                  {instalment.quarter}
                </div>
                <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
                  {Math.round(instalment.cumulativeShare * 100)}%
                </div>
              </div>

              <div className="flex-1 min-w-0">
                <div className="font-body-md text-body-md text-on-surface">
                  {inrShort(instalment.dueInrMinor)} due
                </div>
                <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
                  {shortDate(instalment.dueOn)} {'·'} {daysUntil(instalment.dueOn)}
                  {instalment.challanNumber ? ` · ${instalment.challanNumber}` : ''}
                </div>
              </div>

              <div className="text-right shrink-0">
                <Badge tone={INSTALMENT_TONE[instalment.status]}>
                  {label(instalment.status)}
                </Badge>
                {instalment.shortfallInrMinor > 0 ? (
                  <div className="font-label-mono-xs text-label-mono-xs text-danger-fg tnum mt-0.5">
                    {inrShort(instalment.shortfallInrMinor)} short
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Deduction ledger */}
      <Card>
        <SectionHeader
          title="Deduction ledger"
          meta={inrShort(tax.deductions.totalClaimableInrMinor)}
          action={
            <Button icon="add" onClick={() => setDeductionOpen(true)}>
              Add expense
            </Button>
          }
        />
        {tax.deductions.byCategory.length === 0 ? (
          <EmptyState
            icon="receipt"
            title="No expenses logged"
            detail="Logged business expenses roll up here and feed the books-versus-presumptive comparison."
          />
        ) : (
          <div className="space-y-space-sm">
            {tax.deductions.byCategory.map((category) => {
              const share =
                tax.deductions.totalClaimableInrMinor === 0
                  ? 0
                  : (category.amountInrMinor / tax.deductions.totalClaimableInrMinor) * 100;
              return (
                <div key={category.category} className="space-y-1">
                  <div className="flex items-center justify-between gap-space-sm">
                    <span className="font-body-md text-body-md text-on-surface truncate">
                      {label(category.category)}
                    </span>
                    <span className="font-label-mono-md text-label-mono-md text-on-surface tnum shrink-0">
                      {inrShort(category.amountInrMinor)}
                      <span className="text-on-surface-variant"> ({category.count})</span>
                    </span>
                  </div>
                  <ProgressMeter value={share} max={100} tone="primary" height={4} />
                </div>
              );
            })}
          </div>
        )}

        {deductionsQuery.data && deductionsQuery.data.items.length > 0 ? (
          <div className="mt-space-md border-t border-outline-variant/40 pt-space-sm divide-y divide-outline-variant/40">
            {deductionsQuery.data.items.slice(0, 8).map((deduction) => (
              <div
                key={deduction.id}
                className="flex items-center justify-between gap-space-sm py-space-xs"
              >
                <div className="min-w-0">
                  <div className="font-body-md text-body-md text-on-surface truncate">
                    {deduction.vendor}
                  </div>
                  <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant">
                    {label(deduction.category)} {'·'} {shortDate(deduction.incurredOn)}
                  </div>
                </div>
                <span className="font-label-mono-md text-label-mono-md text-on-surface tnum shrink-0">
                  {inrShort(Math.round(deduction.amountInrMinor * deduction.claimablePct))}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      {/* Disclaimer - returned by the API, rendered verbatim. */}
      <div className="flex items-start gap-space-sm rounded-xl bg-surface-container-low p-space-md">
        <Icon name="gavel" size={16} className="text-on-surface-variant shrink-0 mt-0.5" />
        <div>
          <p className="font-body-sm text-body-sm text-on-surface-variant">{tax.disclaimer}</p>
          <p className="font-label-mono-xs text-label-mono-xs text-on-surface-variant mt-1">
            Rule set FY {tax.ruleSetFinancialYear}
          </p>
        </div>
      </div>

      <RecordChallanSheet
        open={challanOpen}
        onClose={() => setChallanOpen(false)}
        financialYear={tax.financialYear}
        // Default to the instalment that actually needs paying -- the first
        // overdue one, else the first unpaid one.
        defaultQuarter={
          (tax.advanceTax.instalments.find((i) => i.status === 'overdue') ??
            tax.advanceTax.instalments.find((i) => i.status !== 'paid'))?.quarter
        }
      />
      <NewDeductionSheet
        open={deductionOpen}
        onClose={() => setDeductionOpen(false)}
        financialYear={tax.financialYear}
      />
    </div>
  );
}
