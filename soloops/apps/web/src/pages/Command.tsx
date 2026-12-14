import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, CalendarClock, Flag, Landmark, Radar, Wallet } from 'lucide-react';
import type { JobStage } from '@soloops/shared';
import { api } from '../lib/api';
import { useDisplay } from '../lib/display';
import { daysUntil, initials, isoDate, longDate, pct, shortDate, timeOf } from '../lib/format';
import { CATEGORY, STAGE } from '../lib/meta';
import { useAction, useFunnel, useInvoiceSummary, useJobs, usePlanner, useTax } from '../lib/queries';
import { Badge, Card, CardHead, cx, Empty, ErrorBox, Metric, Segmented, Spinner } from '../ui/kit';
import { useQuickAdd } from '../Shell';

const ACTIVE: JobStage[] = ['cv_tailored', 'applied', 'screening', 'interviewing', 'offer'];
const FUNNEL_TILES: { label: string; stages: JobStage[]; tint: string }[] = [
  { label: 'Wish', stages: ['sourced'], tint: 'bg-slate-500' },
  { label: 'Tailor', stages: ['cv_tailored'], tint: 'bg-slate-300' },
  { label: 'Sent', stages: ['applied'], tint: 'bg-indigo-300' },
  { label: 'Loop', stages: ['screening', 'interviewing', 'offer'], tint: 'bg-brand' },
  { label: 'Won', stages: ['contracted'], tint: 'bg-emerald-400' },
];

export function CommandPage() {
  const { show } = useDisplay();
  const quick = useQuickAdd();
  const funnel = useFunnel();
  const summary = useInvoiceSummary();
  const tax = useTax();
  const jobs = useJobs({ sort: 'updated_desc' });
  const today = isoDate();
  const planner = usePlanner({ from: today, to: today, view: 'day' });
  const [tab, setTab] = useState<'funnel' | 'revenue'>('funnel');

  const toggleTask = useAction(({ id, done }: { id: string; done: boolean }) => api.patch(`/planner/tasks/${id}`, { done }), {
    invalidate: [['planner']],
  });

  const allJobs = jobs.data?.items ?? [];
  const live = allJobs.filter((j) => ACTIVE.includes(j.stage));
  const loops = allJobs.filter((j) => j.stage === 'screening' || j.stage === 'interviewing').length;
  const won = allJobs.filter((j) => j.stage === 'contracted').length;
  const day = planner.data?.days[0];
  const blocksToday = day?.blocks ?? [];
  const openTasks = (day?.tasks ?? []).filter((t) => !t.done);
  const followUps = useMemo(
    () =>
      allJobs
        .filter((j) => j.nextActionAt && !['rejected', 'withdrawn', 'contracted'].includes(j.stage))
        .sort((a, b) => a.nextActionAt!.localeCompare(b.nextActionAt!))
        .slice(0, 4),
    [allJobs],
  );

  const stageCount = (stages: JobStage[]) =>
    (funnel.data?.stages ?? []).filter((s) => stages.includes(s.stage)).reduce((n, s) => n + s.count, 0);
  const totalFunnel = FUNNEL_TILES.reduce((n, t) => n + stageCount(t.stages), 0);
  const nextTax = tax.data?.advanceTax.nextDue;

  return (
    <div className="space-y-4">
      {/* Desk status */}
      <Card className="flex items-center gap-3 !py-3">
        <div className="relative rounded-md bg-emerald-100 p-2 text-emerald-700">
          <Radar className="h-5 w-5" />
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink">
            Desk status · {loops > 2 ? 'High velocity' : live.length ? 'Active' : 'Getting started'}
          </div>
          <div className="truncate text-[13px] text-ink-2">
            {loops} live interview loop{loops === 1 ? '' : 's'} · {won} active contract{won === 1 ? '' : 's'} · {blocksToday.length} block
            {blocksToday.length === 1 ? '' : 's'} today
          </div>
        </div>
        {funnel.data && (
          <span className="hidden font-mono text-[11px] text-emerald-700 sm:inline">● +{funnel.data.addedThisWeek} this week</span>
        )}
      </Card>

      {/* Metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          label="Active apps"
          value={live.length}
          icon={<Briefcase className="h-4 w-4" />}
          badge={funnel.data ? <Badge tone="good">+{funnel.data.addedThisWeek} wk</Badge> : null}
        />
        <Metric
          label="Interview rate"
          value={pct(funnel.data?.interviewRatePct)}
          badge={<Badge tone="brand" dot>{loops} active rounds</Badge>}
        />
        <Metric
          label="Collected (FY)"
          tone="good"
          icon={<Wallet className="h-4 w-4" />}
          value={summary.data ? show(summary.data.collectedInrMinor, 'INR', true) : '—'}
          sub={summary.data ? `${show(summary.data.outstandingMinor, summary.data.billedCurrency, true)} outstanding` : undefined}
        />
        <Metric
          label={nextTax ? `Adv. tax (${nextTax.quarter})` : 'Advance tax'}
          tone={nextTax && nextTax.shortfallInrMinor > 0 ? 'warn' : 'ink'}
          icon={<Landmark className="h-4 w-4" />}
          value={nextTax ? show(nextTax.shortfallInrMinor || nextTax.dueInrMinor, 'INR', true) : '—'}
          sub={nextTax ? `Due ${shortDate(nextTax.dueOn)} (${daysUntil(nextTax.dueOn)}d)` : 'Nothing due'}
          badge={
            tax.data ? (
              <Badge tone="brand" dot>
                {Math.round(tax.data.advanceTax.setAsidePct)}% set aside
              </Badge>
            ) : null
          }
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        {/* Funnel */}
        <Card className="lg:col-span-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'funnel', label: 'Pipeline funnel' },
                { value: 'revenue', label: 'Revenue projection' },
              ]}
            />
            <span className="font-mono text-[11px] text-ink-3">{funnel.data?.totalOpportunities ?? 0} OPS</span>
          </div>
          {funnel.isLoading ? (
            <Spinner />
          ) : funnel.error ? (
            <ErrorBox error={funnel.error} onRetry={() => funnel.refetch()} />
          ) : tab === 'funnel' ? (
            <>
              <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-slate-100">
                {FUNNEL_TILES.map((t) => {
                  const n = stageCount(t.stages);
                  return n ? <div key={t.label} className={cx(t.tint, 'border-r border-white')} style={{ width: `${(n / totalFunnel) * 100}%` }} /> : null;
                })}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {FUNNEL_TILES.map((t) => (
                  <Link
                    to="/pipeline"
                    key={t.label}
                    className={cx(
                      'rounded-md py-2 text-center',
                      t.label === 'Won' ? 'bg-emerald-100 text-emerald-800' : t.label === 'Loop' ? 'bg-indigo-100 text-brand' : 'bg-slate-100 text-ink-2',
                    )}
                  >
                    <div className="font-mono text-[10px] uppercase tracking-wider">{t.label}</div>
                    <div className="font-mono text-[18px] font-semibold">{stageCount(t.stages)}</div>
                  </Link>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
                <span>
                  Offer rate <b className="font-mono">{pct(funnel.data?.offerRatePct)}</b>
                </span>
                <Link to="/pipeline" className="inline-flex items-center gap-1 font-medium text-brand">
                  Inspect pipeline <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <span className="text-[12px] text-ink-3">Weighted pipeline</span>
                <span className="font-mono text-[22px] font-semibold text-brand">
                  {show(funnel.data?.weightedPipelineUsdMinor ?? 0, 'USD', true)}
                </span>
              </div>
              {(funnel.data?.stages ?? [])
                .filter((s) => s.valueUsdMinor > 0)
                .map((s) => (
                  <div key={s.stage} className="flex items-center gap-2 text-[12px]">
                    <span className="w-24 shrink-0 text-ink-2">{STAGE[s.stage].label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-brand/70"
                        style={{ width: `${(s.weightedValueUsdMinor / Math.max(1, funnel.data!.weightedPipelineUsdMinor)) * 100}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-mono">{show(s.weightedValueUsdMinor, 'USD', true)}</span>
                  </div>
                ))}
              {!funnel.data?.stages.some((s) => s.valueUsdMinor > 0) && (
                <p className="text-[12px] text-ink-3">Add an expected value and probability to opportunities to see a forecast.</p>
              )}
            </div>
          )}
        </Card>

        {/* Priority actions */}
        <Card className="lg:col-span-2">
          <CardHead
            icon={<Flag className="h-4 w-4" />}
            title="Priority actions"
            right={<Badge tone="muted">{openTasks.length + followUps.length} pending</Badge>}
          />
          <div className="space-y-2">
            {followUps.map((j) => {
              const d = daysUntil(isoDate(new Date(j.nextActionAt!)));
              return (
                <Link to="/pipeline" key={j.id} className="block rounded-md border border-line bg-slate-50 px-3 py-2 hover:bg-slate-100">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-medium text-ink">{j.nextActionNote || `Follow up · ${j.company}`}</span>
                    <Badge tone={d < 0 ? 'bad' : d === 0 ? 'warn' : 'muted'}>
                      {d < 0 ? `${-d}d late` : d === 0 ? `Today ${timeOf(j.nextActionAt!)}` : shortDate(j.nextActionAt!)}
                    </Badge>
                  </div>
                  <div className="truncate text-[12px] text-ink-3">
                    {j.company} · {j.role}
                  </div>
                </Link>
              );
            })}
            {openTasks.slice(0, 5).map((t) => (
              <label key={t.id} className="flex cursor-pointer items-start gap-2.5 rounded-md border border-line px-3 py-2 hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-[#4F46E5]"
                  checked={t.done}
                  onChange={(e) => toggleTask.mutate({ id: t.id, done: e.target.checked })}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] text-ink">{t.title}</div>
                  <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                    <span className={cx('h-1.5 w-1.5 rounded-full', CATEGORY[t.category].dot)} />
                    {CATEGORY[t.category].label}
                    {t.dueOn && <span className="font-mono">· due {shortDate(t.dueOn)}</span>}
                  </div>
                </div>
                {(t.priority === 'high' || t.priority === 'urgent') && <Badge tone={t.priority === 'urgent' ? 'bad' : 'warn'}>{t.priority}</Badge>}
              </label>
            ))}
            {!openTasks.length && !followUps.length && (
              <Empty title="Inbox zero" icon={<CalendarClock className="h-6 w-6" />}>
                Add tasks in the Planner, or set a next action on an opportunity.
              </Empty>
            )}
          </div>
        </Card>
      </div>

      {/* Opportunities */}
      <Card pad={false}>
        <div className="flex items-center justify-between px-4 pt-4">
          <CardHead icon={<Briefcase className="h-4 w-4" />} title="Opportunities & contracts" />
          <Link to="/pipeline" className="mb-3 font-mono text-[11px] font-semibold uppercase text-brand">
            View all
          </Link>
        </div>
        {jobs.isLoading ? (
          <Spinner />
        ) : allJobs.length === 0 ? (
          <div className="p-4 pt-0">
            <Empty title="No opportunities yet" action={<button className="text-[13px] font-medium text-brand" onClick={() => quick('job')}>+ Add your first opportunity</button>}>
              Track roles and contracts from wishlist to signed.
            </Empty>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {allJobs
              .filter((j) => !['rejected', 'withdrawn'].includes(j.stage))
              .slice(0, 6)
              .map((j) => (
                <li key={j.id}>
                  <Link to="/pipeline" className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand font-head text-[14px] font-bold text-white">
                      {initials(j.company)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-head text-[14px] font-semibold">{j.company}</div>
                      <div className="truncate text-[12px] text-ink-3">{j.role}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Badge tone={STAGE[j.stage].tone}>{STAGE[j.stage].label}</Badge>
                        {j.atsScore !== null && <Badge tone={j.atsScore >= 85 ? 'good' : j.atsScore >= 70 ? 'warn' : 'bad'}>ATS {j.atsScore}%</Badge>}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-[13px] font-semibold">
                        {j.rate ? `${show(j.rate.minor, j.rate.currency)}${j.ratePeriod && j.ratePeriod !== 'fixed' ? `/${j.ratePeriod === 'hour' ? 'hr' : j.ratePeriod}` : ''}` : '—'}
                      </div>
                      <div className="font-mono text-[10px] text-ink-3">{j.appliedAt ? `Applied ${longDate(j.appliedAt)}` : j.engagementType.replace('_', ' ')}</div>
                    </div>
                  </Link>
                </li>
              ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
