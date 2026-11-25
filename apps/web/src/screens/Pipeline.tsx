import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  JOB_FUNNEL_ORDER,
  REMOTE_REGION_LABELS,
  type Job,
  type JobList,
  type JobStage,
  type RemoteRegion,
} from '@soloops/shared';
import { useCurrency } from '../components/shell/CurrencyToggle.tsx';
import { NewJobSheet } from '../components/domain/create.tsx';
import { KanbanBoard } from '../components/domain/kanban.tsx';
import { OpportunityRow } from '../components/domain/pipeline.tsx';
import {
  Badge,
  Button,
  Card,
  Caption,
  DetailRow,
  EmptyState,
  ErrorState,
  Icon,
  SectionHeader,
  SegmentedControl,
  Sheet,
  Skeleton,
  cx,
} from '../components/ui/index.tsx';
import { ApiRequestError, api } from '../lib/api.ts';
import { label, money, shortDate } from '../lib/format.ts';

const STAGE_FILTERS: Array<{ value: JobStage | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  ...JOB_FUNNEL_ORDER.map((stage) => ({ value: stage, label: label(stage) })),
];

/** Opportunity CRM. Stage is kept in the URL so the dashboard can deep-link. */
export function Pipeline() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { display, toDisplay } = useCurrency();

  const stageParam = searchParams.get('stage');
  const stage: JobStage | 'all' =
    stageParam && JOB_FUNNEL_ORDER.includes(stageParam as JobStage)
      ? (stageParam as JobStage)
      : 'all';
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Job | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  /** Kanban is the spec's default; the table is the dense alternative. */
  const [view, setView] = useState<'board' | 'table'>('board');
  const [region, setRegion] = useState<RemoteRegion | 'all'>('all');
  /** Hourly-rate floor in major units; 0 means no floor. */
  const [minRate, setMinRate] = useState(0);

  const jobsQuery = useQuery({
    queryKey: ['jobs', 'list', stage, search, region, minRate],
    queryFn: () =>
      api.get<JobList>(API_ROUTES.jobs, {
        limit: 100,
        // The board shows every column at once, so a stage filter would empty
        // five of the six; it applies to the table only.
        stage: view === 'board' || stage === 'all' ? undefined : stage,
        q: search || undefined,
        region: region === 'all' ? undefined : region,
        rateMinMinor: minRate > 0 ? minRate * 100 : undefined,
        sort: 'updated_desc',
      }),
  });

  const moveStage = useMutation({
    mutationFn: ({ id, next }: { id: string; next: JobStage }) =>
      api.post<Job>(`${API_ROUTES.jobs}/${id}/stage`, { stage: next }),
    onSuccess: (updated) => {
      setSelected(updated);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const items = jobsQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-space-md">
      {/* Filters */}
      <div className="space-y-space-sm">
        <div className="flex items-center gap-space-sm">
          <div className="flex-1 flex items-center gap-space-xs bg-surface-container rounded-lg px-space-sm h-9">
            <Icon name="search" size={16} className="text-on-surface-variant shrink-0" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search company or role"
              className="flex-1 bg-transparent font-body-md text-body-md text-on-surface placeholder:text-on-surface-variant outline-none min-w-0"
            />
            {search ? (
              <button type="button" onClick={() => setSearch('')} aria-label="Clear search">
                <Icon name="close" size={16} className="text-on-surface-variant" />
              </button>
            ) : null}
          </div>
          <Badge tone="neutral" className="shrink-0">
            {jobsQuery.data?.total ?? 0}
          </Badge>
          <SegmentedControl<'board' | 'table'>
            value={view}
            onChange={setView}
            options={[
              { value: 'board', label: 'Board' },
              { value: 'table', label: 'Table' },
            ]}
          />
        </div>

        {/* Region pills + compensation floor, per the spec's top controls. */}
        <div className="flex flex-wrap items-center gap-space-sm">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(['all', 'global', 'us_overlap', 'eu', 'apac'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setRegion(value as RemoteRegion | 'all')}
                className={cx(
                  'shrink-0 rounded-lg px-space-sm py-1 font-label-ui text-label-ui transition-all',
                  region === value
                    ? 'bg-slate-dark text-white'
                    : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
                )}
              >
                {value === 'all' ? 'All regions' : REMOTE_REGION_LABELS[value]}
              </button>
            ))}
          </div>

          <label className="flex min-w-[200px] flex-1 items-center gap-space-xs">
            <span className="shrink-0 font-label-ui text-label-ui text-on-surface-variant">
              Min rate
            </span>
            <input
              type="range"
              min={0}
              max={250}
              step={5}
              value={minRate}
              onChange={(e) => setMinRate(Number(e.target.value))}
              className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-surface-container accent-primary"
              aria-label="Minimum hourly rate"
            />
            <span className="w-16 shrink-0 text-right font-label-mono-xs text-label-mono-xs text-on-surface tnum">
              {minRate === 0 ? 'Any' : `$${minRate}/hr`}
            </span>
          </label>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
          {STAGE_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() =>
                setSearchParams(filter.value === 'all' ? {} : { stage: filter.value })
              }
              className={cx(
                'shrink-0 px-space-sm py-1 rounded-lg font-label-ui text-label-ui transition-all',
                stage === filter.value
                  ? 'bg-primary-container text-on-primary shadow-primary font-semibold'
                  : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      <Card>
        <SectionHeader
          title={stage === 'all' ? 'All opportunities' : label(stage)}
          meta={`${items.length} shown`}
          action={
            <Button variant="primary" icon="add" onClick={() => setAddOpen(true)}>
              Add Opportunity
            </Button>
          }
        />
        {jobsQuery.isPending ? (
          <div className="space-y-space-sm">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        ) : jobsQuery.isError ? (
          <ErrorState
            message={
              jobsQuery.error instanceof ApiRequestError
                ? jobsQuery.error.message
                : 'Could not load opportunities.'
            }
            requestId={
              jobsQuery.error instanceof ApiRequestError ? jobsQuery.error.requestId : undefined
            }
            onRetry={() => void jobsQuery.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon="work_outline"
            title={search ? 'No matches' : 'No opportunities in this stage'}
            detail={
              search
                ? 'Try a different company or role.'
                : 'Opportunities you add will appear here and feed the funnel.'
            }
          />
        ) : view === 'board' ? (
          <KanbanBoard
            jobs={items}
            movingId={moveStage.isPending ? moveStage.variables?.id : null}
            onOpen={setSelected}
            onMove={(job, next) => moveStage.mutate({ id: job.id, next })}
          />
        ) : (
          <div className="divide-y divide-outline-variant/40">
            {items.map((job) => (
              <OpportunityRow
                key={job.id}
                job={job}
                displayCurrency={display}
                convert={toDisplay}
                onClick={setSelected}
              />
            ))}
          </div>
        )}
      </Card>

      {/* Detail drawer */}
      <Sheet
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.company}` : ''}
      >
        {selected ? (
          <>
            <div>
              <h3 className="font-headline-lg text-headline-lg text-on-surface">
                {selected.role}
              </h3>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                {selected.location ?? 'Location not set'}
                {selected.remote ? ' · Remote' : ''}
              </p>
            </div>

            <div className="bg-surface-container-low rounded-xl p-space-md">
              <DetailRow
                label="Rate"
                value={
                  selected.rate
                    ? `${money(selected.rate.minor, selected.rate.currency)} / ${selected.ratePeriod ?? 'hr'}`
                    : 'Not set'
                }
              />
              <DetailRow
                label="Expected value"
                value={
                  selected.expectedValueUsdMinor !== null
                    ? money(toDisplay(selected.expectedValueUsdMinor), display)
                    : 'Not set'
                }
              />
              <DetailRow label="Close probability" value={`${selected.probability}%`} />
              <DetailRow label="ATS score" value={selected.atsScore !== null ? `${selected.atsScore}%` : 'No scan'} />
              <DetailRow label="Engagement" value={label(selected.engagementType)} mono={false} />
              <DetailRow label="Source" value={label(selected.source)} mono={false} />
              <DetailRow label="Applied" value={shortDate(selected.appliedAt)} />
            </div>

            {selected.contactName || selected.contactEmail ? (
              <div className="bg-surface-container-low rounded-xl p-space-md">
                <DetailRow label="Contact" value={selected.contactName ?? '—'} mono={false} />
                <DetailRow label="Email" value={selected.contactEmail ?? '—'} mono={false} />
              </div>
            ) : null}

            {selected.nextActionNote ? (
              <Card className="border border-warning/30 bg-warning-subtle">
                <Caption>Next action</Caption>
                <p className="font-body-md text-body-md text-on-surface mt-0.5">
                  {selected.nextActionNote}
                </p>
                <p className="font-label-mono-xs text-label-mono-xs text-on-surface-variant mt-0.5">
                  {shortDate(selected.nextActionAt)}
                </p>
              </Card>
            ) : null}

            <div>
              <Caption className="block mb-space-xs">Move to stage</Caption>
              <div className="flex flex-wrap gap-1">
                {JOB_FUNNEL_ORDER.filter((s) => s !== selected.stage).map((next) => (
                  <Button
                    key={next}
                    variant="secondary"
                    onClick={() => moveStage.mutate({ id: selected.id, next })}
                    loading={moveStage.isPending && moveStage.variables?.next === next}
                  >
                    {label(next)}
                  </Button>
                ))}
              </div>
              {moveStage.isError ? (
                <p className="font-body-sm text-body-sm text-danger-fg mt-space-xs">
                  {moveStage.error instanceof ApiRequestError
                    ? moveStage.error.message
                    : 'Could not change the stage.'}
                </p>
              ) : null}
            </div>

            {selected.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {selected.tags.map((tag) => (
                  <Badge key={tag} tone="neutral">
                    {tag}
                  </Badge>
                ))}
              </div>
            ) : null}

            {selected.jdText ? (
              <details>
                <summary className="font-label-ui text-label-ui uppercase tracking-wider text-on-surface-variant cursor-pointer">
                  Job description
                </summary>
                <p className="font-body-sm text-body-sm text-on-surface-variant mt-space-sm whitespace-pre-wrap">
                  {selected.jdText}
                </p>
              </details>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <NewJobSheet open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  );
}
