import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  type Invoice,
  type InvoiceSummary,
  type JobFunnel,
  type JobList,
  type PlannerResponse,
  type TaxSnapshot,
} from '@soloops/shared';
import { useCurrency } from '../components/shell/CurrencyToggle.tsx';
import {
  ComplianceMeter,
  FunnelBar,
  FunnelFooter,
  MetricCard,
} from '../components/domain/metrics.tsx';
import { ActionItem, OpportunityRow } from '../components/domain/pipeline.tsx';
import {
  Badge,
  Card,
  Caption,
  ErrorState,
  Icon,
  SectionHeader,
  SegmentedControl,
  Skeleton,
} from '../components/ui/index.tsx';
import { ApiRequestError, api } from '../lib/api.ts';
import { daysUntil, inrShort, money, percent } from '../lib/format.ts';

/**
 * Command Center - the executive overview.
 *
 * Reads from four endpoints. Each panel renders as soon as its own query
 * resolves rather than waiting on the slowest, so the dashboard fills in
 * progressively instead of showing one long spinner.
 */
export function CommandCenter() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { display, toDisplay } = useCurrency();
  const [cockpitTab, setCockpitTab] = useState<'funnel' | 'revenue'>('funnel');

  const funnelQuery = useQuery({
    queryKey: ['jobs', 'funnel'],
    queryFn: () => api.get<JobFunnel>(`${API_ROUTES.jobs}/funnel`),
  });

  const recentQuery = useQuery({
    queryKey: ['jobs', 'recent'],
    queryFn: () => api.get<JobList>(API_ROUTES.jobs, { limit: 5, sort: 'updated_desc' }),
  });

  const financeQuery = useQuery({
    queryKey: ['invoices', 'summary'],
    queryFn: () => api.get<InvoiceSummary>(`${API_ROUTES.invoices}/summary`),
  });

  const taxQuery = useQuery({
    queryKey: ['tax', 'snapshot'],
    queryFn: () => api.get<TaxSnapshot>(API_ROUTES.tax),
  });

  /** Today's planner, for the tickable half of the checklist. */
  const plannerQuery = useQuery({
    queryKey: ['planner', 'today'],
    queryFn: () => api.get<PlannerResponse>(API_ROUTES.planner, { view: 'day' }),
  });

  /** Ticking a task completes it; ticking a follow-up clears its reminder. */
  const completeTask = useMutation({
    mutationFn: (id: string) => api.patch(`${API_ROUTES.planner}/tasks/${id}`, { done: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['planner'] });
    },
  });
  const clearFollowUp = useMutation({
    mutationFn: (id: string) =>
      api.patch(`${API_ROUTES.jobs}/${id}`, { nextActionAt: null, nextActionNote: null }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const overdueQuery = useQuery({
    queryKey: ['invoices', 'overdue'],
    queryFn: () =>
      api.get<{ items: Invoice[] }>(API_ROUTES.invoices, { status: 'overdue', limit: 3 }),
  });

  const funnel = funnelQuery.data;
  const finance = financeQuery.data;
  const tax = taxQuery.data;
  const nextTax = tax?.advanceTax.nextDue;

  return (
    <div className="flex flex-col gap-space-md">
      {/* Ambient desk-status banner */}
      <Card className="flex items-center justify-between gap-space-sm">
        <div className="flex items-center gap-space-sm min-w-0">
          <div className="relative flex items-center justify-center w-7 h-7 rounded-lg bg-tertiary-fixed text-tertiary shrink-0">
            <Icon name="radar" size={16} />
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-tertiary-container animate-ping" />
          </div>
          <div className="flex flex-col min-w-0">
            <Caption className="truncate">
              Desk status:{' '}
              {(funnel?.addedThisWeek ?? 0) >= 5 ? 'high velocity' : 'steady'}
            </Caption>
            <span className="font-body-sm text-body-sm text-on-surface-variant truncate">
              {funnel
                ? `${funnel.stages.find((s) => s.stage === 'interviewing')?.count ?? 0} live interview loops · ${
                    funnel.stages.find((s) => s.stage === 'contracted')?.count ?? 0
                  } active contracts`
                : 'Loading pipeline…'}
            </span>
          </div>
        </div>
        {funnel ? (
          <Badge tone="success" dot className="shrink-0">
            +{funnel.addedThisWeek} this wk
          </Badge>
        ) : null}
      </Card>

      {/* KPI bento grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-space-sm">
        {funnelQuery.isPending ? (
          <>
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </>
        ) : funnelQuery.isError ? (
          <div className="col-span-2 lg:col-span-4">
            <ErrorState
              message={
                funnelQuery.error instanceof ApiRequestError
                  ? funnelQuery.error.message
                  : 'Could not load the pipeline.'
              }
              requestId={
                funnelQuery.error instanceof ApiRequestError
                  ? funnelQuery.error.requestId
                  : undefined
              }
              onRetry={() => void funnelQuery.refetch()}
            />
          </div>
        ) : funnel ? (
          <>
            <MetricCard
              caption="Active apps"
              value={funnel.totalOpportunities}
              badge={<Badge tone="success">+{funnel.addedThisWeek} wk</Badge>}
              sparkline={funnel.stages.map((s) => s.count)}
            />
            <MetricCard
              caption="Interview rate"
              value={percent(funnel.interviewRatePct)}
              icon="call_made"
              footer={
                <Badge tone="primary" dot>
                  {funnel.stages.find((s) => s.stage === 'interviewing')?.count ?? 0} active rounds
                </Badge>
              }
            />
            <MetricCard
              caption="Weighted pipeline"
              value={money(toDisplay(funnel.weightedPipelineUsdMinor), display, { compact: true })}
              secondary={
                display === 'USD'
                  ? `${inrShort(toDisplay(funnel.weightedPipelineUsdMinor))} equivalent`
                  : money(funnel.weightedPipelineUsdMinor, 'USD', { compact: true })
              }
              icon="payments"
              iconTone="info"
              footer={
                finance ? (
                  <Badge tone="neutral">
                    {money(finance.outstandingMinor, 'USD', { compact: true })} outstanding
                  </Badge>
                ) : null
              }
            />
            <MetricCard
              caption={nextTax ? `Adv. tax (${nextTax.quarter})` : 'Adv. tax'}
              value={nextTax ? inrShort(nextTax.shortfallInrMinor) : '—'}
              secondary={
                nextTax ? `Due ${nextTax.dueOn} (${daysUntil(nextTax.dueOn)})` : 'Nothing due'
              }
              icon="event_busy"
              iconTone={nextTax?.status === 'overdue' ? 'danger' : 'warning'}
              footer={
                tax ? (
                  <Badge
                    tone={tax.advanceTax.setAsidePct >= 80 ? 'success' : 'warning'}
                    dot
                  >
                    {percent(tax.advanceTax.setAsidePct, 0)} set aside
                  </Badge>
                ) : null
              }
            />
          </>
        ) : null}
      </div>

      {/* Pipeline / revenue cockpit */}
      <Card className="space-y-space-md">
        <div className="flex items-center justify-between gap-space-sm">
          <SegmentedControl
            options={[
              { value: 'funnel', label: 'Pipeline funnel' },
              { value: 'revenue', label: 'Revenue projection' },
            ]}
            value={cockpitTab}
            onChange={setCockpitTab}
          />
          {funnel ? (
            <span className="font-label-mono-xs text-label-mono-xs text-on-surface-variant shrink-0">
              {funnel.totalOpportunities} OPS
            </span>
          ) : null}
        </div>

        {funnel ? (
          cockpitTab === 'funnel' ? (
            <>
              <FunnelBar
                funnel={funnel}
                onStageClick={(stage) => navigate(`/pipeline?stage=${stage}`)}
              />
              <FunnelFooter funnel={funnel} displayCurrency={display} convert={toDisplay} />
            </>
          ) : (
            <RevenueProjection funnel={funnel} displayCurrency={display} convert={toDisplay} />
          )
        ) : (
          <Skeleton className="h-24" />
        )}
      </Card>

      {/* Compliance headroom */}
      {tax ? (
        <Card className="space-y-space-md">
          <SectionHeader
            title="Statutory headroom"
            meta={tax.financialYear}
            action={
              <button
                type="button"
                onClick={() => navigate('/tax')}
                className="font-label-ui text-label-ui uppercase tracking-wide text-primary px-space-xs py-1 rounded-lg hover:bg-primary-fixed transition-colors"
              >
                Vault
              </button>
            }
          />
          <ComplianceMeter
            caption="Gross receipts vs 44ADA ceiling"
            used={tax.grossReceiptsInrMinor}
            limit={tax.presumptive.applicableLimitInrMinor}
            formatValue={inrShort}
            markerAt={tax.presumptive.limitInrMinor}
            markerLabel={`Lower ceiling ${inrShort(tax.presumptive.limitInrMinor)}`}
            note={`Deemed profit at ${Math.round(tax.presumptive.profitRate * 100)}% is ${inrShort(
              tax.presumptive.deemedProfitInrMinor,
            )}.`}
          />
        </Card>
      ) : null}

      {/* Today's actions */}
      <Card>
        <SectionHeader title="Action today" />
        <div className="divide-y divide-outline-variant/40">
          {nextTax && nextTax.shortfallInrMinor > 0 ? (
            <ActionItem
              icon="account_balance"
              tone={nextTax.status === 'overdue' ? 'danger' : 'warning'}
              title={`Pay ${nextTax.quarter} advance tax`}
              detail={`${inrShort(nextTax.shortfallInrMinor)} short · due ${nextTax.dueOn}`}
              onAct={() => navigate('/tax')}
            />
          ) : null}

          {(overdueQuery.data?.items ?? []).map((invoice) => (
            <ActionItem
              key={invoice.id}
              icon="receipt_long"
              tone="danger"
              title={`Chase ${invoice.number}`}
              detail={`${invoice.client?.name ?? 'Client'} · ${money(
                invoice.totalMinor,
                invoice.currency,
              )} overdue ${daysUntil(invoice.dueOn)}`}
              onAct={() => navigate('/finance')}
            />
          ))}

          {(finance?.pendingFircCount ?? 0) > 0 ? (
            <ActionItem
              icon="verified"
              tone="info"
              title="Collect outstanding FIRCs"
              detail={`${finance?.pendingFircCount} settled invoice(s) lack inward-remittance proof`}
              onAct={() => navigate('/finance')}
            />
          ) : null}

          {(recentQuery.data?.items ?? [])
            .filter((job) => job.nextActionAt !== null)
            .slice(0, 2)
            .map((job) => (
              <ActionItem
                key={job.id}
                icon="forum"
                tone="primary"
                title={job.nextActionNote ?? `Follow up with ${job.company}`}
                detail={`${job.role} · ${daysUntil(job.nextActionAt)}`}
                onAct={() => navigate('/pipeline')}
                onComplete={() => clearFollowUp.mutate(job.id)}
                completing={clearFollowUp.isPending && clearFollowUp.variables === job.id}
              />
            ))}

          {(plannerQuery.data?.days?.[0]?.tasks ?? [])
            .filter((task) => !task.done)
            .slice(0, 4)
            .map((task) => (
              <ActionItem
                key={task.id}
                icon="task_alt"
                tone={task.priority === 'urgent' || task.priority === 'high' ? 'warning' : 'neutral'}
                title={task.title}
                detail={task.dueOn ? `Due ${daysUntil(task.dueOn)}` : 'No due date'}
                actLabel="Plan"
                onAct={() => navigate('/planner')}
                onComplete={() => completeTask.mutate(task.id)}
                completing={completeTask.isPending && completeTask.variables === task.id}
              />
            ))}
        </div>
      </Card>

      {/* Recent opportunities */}
      <Card>
        <SectionHeader
          title="Recent opportunities"
          action={
            <button
              type="button"
              onClick={() => navigate('/pipeline')}
              className="font-label-ui text-label-ui uppercase tracking-wide text-primary px-space-xs py-1 rounded-lg hover:bg-primary-fixed transition-colors"
            >
              All
            </button>
          }
        />
        {recentQuery.isPending ? (
          <div className="space-y-space-sm">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : (
          <div className="divide-y divide-outline-variant/40">
            {(recentQuery.data?.items ?? []).map((job) => (
              <OpportunityRow
                key={job.id}
                job={job}
                displayCurrency={display}
                convert={toDisplay}
                onClick={() => navigate('/pipeline')}
              />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Weighted vs unweighted value per stage, as a simple bar comparison. */
function RevenueProjection({
  funnel,
  displayCurrency,
  convert,
}: {
  funnel: JobFunnel;
  displayCurrency: string;
  convert: (usdMinor: number) => number;
}) {
  const max = Math.max(1, ...funnel.stages.map((s) => s.valueUsdMinor));

  return (
    <div className="space-y-space-sm">
      {funnel.stages.map((stage) => (
        <div key={stage.stage} className="space-y-1">
          <div className="flex items-center justify-between gap-space-sm">
            <span className="font-body-sm text-body-sm text-on-surface capitalize">
              {stage.stage.replace(/_/g, ' ')}
            </span>
            <span className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
              {money(convert(stage.weightedValueUsdMinor), displayCurrency, { compact: true })}
              {' / '}
              {money(convert(stage.valueUsdMinor), displayCurrency, { compact: true })}
            </span>
          </div>
          <div className="relative h-2 w-full bg-surface-container rounded-full overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-surface-container-high rounded-full"
              style={{ width: `${(stage.valueUsdMinor / max) * 100}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-primary-container rounded-full"
              style={{ width: `${(stage.weightedValueUsdMinor / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
      <p className="font-body-sm text-body-sm text-on-surface-variant">
        Solid bars are probability-weighted; the lighter bar is the full contract value.
      </p>
    </div>
  );
}
