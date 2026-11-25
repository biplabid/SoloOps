import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  type Invoice,
  type InvoiceList,
  type InvoiceStatus,
  type InvoiceSummary,
} from '@soloops/shared';
import {
  InvoiceDetail,
  InvoiceLedgerRow,
  MetricPill,
} from '../components/domain/finance.tsx';
import { InvoiceActions } from '../components/domain/invoice-actions.tsx';
import {
  Card,
  Caption,
  EmptyState,
  ErrorState,
  Icon,
  SectionHeader,
  Sheet,
  Skeleton,
  cx,
} from '../components/ui/index.tsx';
import { ApiRequestError, api } from '../lib/api.ts';
import { inrShort, label, money } from '../lib/format.ts';

const STATUS_FILTERS: Array<{ value: InvoiceStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
];

/** Income & Invoicing: the cross-border ledger and its compliance state. */
export function Finance() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<InvoiceStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Invoice | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['invoices', 'summary'],
    queryFn: () => api.get<InvoiceSummary>(`${API_ROUTES.invoices}/summary`),
  });

  const listQuery = useQuery({
    queryKey: ['invoices', 'list', status, search],
    queryFn: () =>
      api.get<InvoiceList>(API_ROUTES.invoices, {
        limit: 100,
        status: status === 'all' ? undefined : status,
        q: search || undefined,
        sort: 'issued_desc',
      }),
  });

  /** Marks an export invoice's FIRC as issued once the bank confirms it. */
  const markFirc = useMutation({
    mutationFn: (invoice: Invoice) =>
      api.patch<Invoice>(`${API_ROUTES.invoices}/${invoice.id}`, {
        fircStatus: 'firc_issued',
        fircReference: invoice.fircReference ?? `FIRC/${invoice.number}`,
      }),
    onSuccess: (updated) => {
      setSelected(updated);
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
      void queryClient.invalidateQueries({ queryKey: ['tax'] });
    },
  });

  const summary = summaryQuery.data;
  const items = listQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-space-md">
      {/* Summary strip */}
      {summaryQuery.isPending ? (
        <div className="flex gap-space-sm overflow-hidden">
          <Skeleton className="h-24 min-w-[150px] flex-1" />
          <Skeleton className="h-24 min-w-[150px] flex-1" />
          <Skeleton className="h-24 min-w-[150px] flex-1" />
        </div>
      ) : summaryQuery.isError ? (
        <ErrorState
          message={
            summaryQuery.error instanceof ApiRequestError
              ? summaryQuery.error.message
              : 'Could not load the financial summary.'
          }
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : summary ? (
        <div className="flex gap-space-sm overflow-x-auto no-scrollbar snap-x snap-mandatory -mx-margin px-margin">
          <MetricPill
            caption="Total billed"
            value={money(summary.totalBilledMinor, summary.billedCurrency, { compact: true })}
            secondary={`FY ${summary.periodFrom.slice(0, 4)}`}
          />
          <MetricPill
            caption="Collected"
            value={inrShort(summary.collectedInrMinor)}
            secondary="Credited in INR"
            tone="success"
          />
          <MetricPill
            caption="Outstanding"
            value={money(summary.outstandingMinor, summary.billedCurrency, { compact: true })}
            secondary={
              summary.overdueCount > 0
                ? `${summary.overdueCount} overdue`
                : 'Nothing overdue'
            }
            tone={summary.overdueCount > 0 ? 'danger' : 'neutral'}
          />
          <MetricPill
            caption="Realised FX"
            value={`${summary.realisedFxGainInrMinor >= 0 ? '+' : ''}${inrShort(
              summary.realisedFxGainInrMinor,
            )}`}
            secondary="vs rate at issue"
            tone={summary.realisedFxGainInrMinor >= 0 ? 'success' : 'danger'}
          />
        </div>
      ) : null}

      {/* Pipeline stepper + tax link */}
      {summary ? (
        <Card className="space-y-space-sm">
          <SectionHeader
            title="Remittance flow"
            action={
              <Link
                to="/finance/tax"
                className="font-label-ui text-label-ui uppercase tracking-wide text-primary px-space-xs py-1 rounded-lg hover:bg-primary-fixed transition-colors"
              >
                Tax vault
              </Link>
            }
          />
          <div className="flex items-center gap-space-xs overflow-x-auto no-scrollbar">
            {['draft', 'sent', 'paid'].map((stageName, index, all) => {
              const count = summary.pipeline.find((p) => p.stage === stageName)?.count ?? 0;
              return (
                <div key={stageName} className="flex items-center gap-space-xs shrink-0">
                  <div className="flex flex-col items-center gap-0.5 min-w-[64px]">
                    <div
                      className={cx(
                        'flex items-center justify-center w-8 h-8 rounded-lg',
                        count > 0
                          ? 'bg-primary-fixed text-primary'
                          : 'bg-surface-container text-on-surface-variant',
                      )}
                    >
                      <span className="font-label-mono-md text-label-mono-md font-semibold tnum">
                        {count}
                      </span>
                    </div>
                    <Caption>{label(stageName)}</Caption>
                  </div>
                  {index < all.length - 1 ? (
                    <Icon name="chevron_right" size={16} className="text-on-surface-variant" />
                  ) : null}
                </div>
              );
            })}
            <Icon name="chevron_right" size={16} className="text-on-surface-variant shrink-0" />
            <div className="flex flex-col items-center gap-0.5 min-w-[64px] shrink-0">
              <div
                className={cx(
                  'flex items-center justify-center w-8 h-8 rounded-lg',
                  summary.pendingFircCount > 0
                    ? 'bg-warning-subtle text-warning-fg'
                    : 'bg-success-subtle text-success-fg',
                )}
              >
                <span className="font-label-mono-md text-label-mono-md font-semibold tnum">
                  {summary.pendingFircCount}
                </span>
              </div>
              <Caption>FIRC due</Caption>
            </div>
          </div>
        </Card>
      ) : null}

      {/* Filters */}
      <div className="space-y-space-sm">
        <div className="flex items-center gap-space-xs bg-surface-container rounded-lg px-space-sm h-9">
          <Icon name="search" size={16} className="text-on-surface-variant shrink-0" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search invoice number or client"
            className="flex-1 bg-transparent font-body-md text-body-md text-on-surface placeholder:text-on-surface-variant outline-none min-w-0"
          />
        </div>
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => setStatus(filter.value)}
              className={cx(
                'shrink-0 px-space-sm py-1 rounded-lg font-label-ui text-label-ui transition-all',
                status === filter.value
                  ? 'bg-primary-container text-on-primary font-semibold'
                  : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ledger */}
      <Card>
        <SectionHeader title="Invoice ledger" meta={`${items.length} shown`} />
        {listQuery.isPending ? (
          <div className="space-y-space-sm">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : listQuery.isError ? (
          <ErrorState
            message={
              listQuery.error instanceof ApiRequestError
                ? listQuery.error.message
                : 'Could not load invoices.'
            }
            onRetry={() => void listQuery.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon="receipt_long"
            title="No invoices"
            detail="Invoices raised against your clients will appear here with their remittance state."
          />
        ) : (
          <div className="divide-y divide-outline-variant/40">
            {items.map((invoice) => (
              <InvoiceLedgerRow key={invoice.id} invoice={invoice} onClick={setSelected} />
            ))}
          </div>
        )}
      </Card>

      {/* Detail drawer */}
      <Sheet
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected?.number ?? ''}
        footer={
          selected ? (
            <InvoiceActions
              invoice={selected}
              onUpdated={(updated) => {
                setSelected(updated);
                void queryClient.invalidateQueries({ queryKey: ['invoices'] });
                void queryClient.invalidateQueries({ queryKey: ['invoice-summary'] });
                void queryClient.invalidateQueries({ queryKey: ['tax'] });
              }}
              firc={{
                pending: markFirc.isPending,
                onMark: () => markFirc.mutate(selected),
              }}
            />
          ) : null
        }
      >
        {selected ? <InvoiceDetail invoice={selected} /> : null}
      </Sheet>
    </div>
  );
}
