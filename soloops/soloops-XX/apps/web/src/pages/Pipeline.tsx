import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ExternalLink, Pencil, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { KANBAN_COLUMNS, primaryStageFor, REMOTE_REGION_LABELS, type Job, type JobStage, type KanbanColumnId, type RemoteRegion } from '@soloops/shared';
import { api } from '../lib/api';
import { useDisplay } from '../lib/display';
import { longDate, shortDate } from '../lib/format';
import { STAGE, STAGES } from '../lib/meta';
import { useAction, useJobEvents, useJobs } from '../lib/queries';
import { Badge, Button, cx, Empty, ErrorBox, Input, PageHead, Select, Sheet, Spinner } from '../ui/kit';
import { JobForm } from '../forms/JobForm';

function rateText(j: Job, show: ReturnType<typeof useDisplay>['show']) {
  if (!j.rate) return null;
  const per = j.ratePeriod && j.ratePeriod !== 'fixed' ? `/${j.ratePeriod === 'hour' ? 'hr' : j.ratePeriod}` : '';
  const max = j.rateMaxMinor ? `–${show(j.rateMaxMinor, j.rate.currency).replace(/^[^\d]+/, '')}` : '';
  return `${show(j.rate.minor, j.rate.currency)}${max}${per}`;
}

function JobCard({ job, onOpen }: { job: Job; onOpen: () => void }) {
  const { show } = useDisplay();
  return (
    <button
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/job', job.id)}
      onClick={onOpen}
      className="w-full rounded-md border border-line bg-white p-2.5 text-left shadow-card transition hover:border-slate-300 hover:shadow-lift"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-head text-[13px] font-semibold text-ink">{job.role}</div>
          <div className="truncate font-mono text-[11px] text-ink-3">{job.company}</div>
        </div>
        {job.atsScore !== null && (
          <Badge tone={job.atsScore >= 85 ? 'good' : job.atsScore >= 70 ? 'warn' : 'bad'}>{job.atsScore}%</Badge>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {rateText(job, show) && <span className="font-mono text-[11px] font-medium text-ink-2">{rateText(job, show)}</span>}
        {job.remoteRegion && <Badge tone="muted">{REMOTE_REGION_LABELS[job.remoteRegion]}</Badge>}
        {job.stage === 'screening' && <Badge tone="info">Screen</Badge>}
        {job.cvVersionTag && <Badge tone="brand">{job.cvVersionTag}</Badge>}
      </div>
      {job.nextActionAt && (
        <div className="mt-1.5 truncate text-[11px] text-amber-700">→ {job.nextActionNote || 'Next action'} · {shortDate(job.nextActionAt)}</div>
      )}
    </button>
  );
}

function JobDetail({ job, onClose, onEdit }: { job: Job; onClose: () => void; onEdit: () => void }) {
  const { show } = useDisplay();
  const events = useJobEvents(job.id);
  const [stage, setStage] = useState<JobStage>(job.stage);
  const [note, setNote] = useState('');
  const move = useAction((v: { stage: JobStage; note?: string }) => api.post(`/jobs/${job.id}/stage`, v), {
    invalidate: [['jobs']],
    success: 'Stage updated',
  });
  const remove = useAction(() => api.del(`/jobs/${job.id}`), { invalidate: [['jobs']], success: 'Opportunity deleted' });

  return (
    <Sheet
      open
      onClose={onClose}
      title={
        <span>
          {job.company} <span className="font-normal text-ink-3">· {job.role}</span>
        </span>
      }
      footer={
        <>
          <Button
            variant="danger"
            className="mr-auto"
            icon={<Trash2 className="h-4 w-4" />}
            busy={remove.isPending}
            onClick={() => confirm(`Delete ${job.company}? This removes its history too.`) && remove.mutate(undefined, { onSuccess: onClose })}
          >
            Delete
          </Button>
          <Button icon={<Pencil className="h-4 w-4" />} onClick={onEdit}>
            Edit
          </Button>
          <Link to={`/studio?job=${job.id}`}>
            <Button variant="primary" icon={<Sparkles className="h-4 w-4" />}>
              Tailor CV
            </Button>
          </Link>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={STAGE[job.stage].tone}>{STAGE[job.stage].label}</Badge>
          <Badge tone="muted">{job.engagementType.replace('_', ' ')}</Badge>
          <Badge tone="muted">{job.source.replace('_', ' ')}</Badge>
          {job.remote ? <Badge tone="info">Remote{job.remoteRegion ? ` · ${REMOTE_REGION_LABELS[job.remoteRegion]}` : ''}</Badge> : job.location && <Badge tone="muted">{job.location}</Badge>}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Rate', rateText(job, show) ?? '—'],
            ['Probability', `${job.probability}%`],
            ['Exp. value', job.expectedValueUsdMinor ? show(job.expectedValueUsdMinor, 'USD', true) : '—'],
          ].map(([l, v]) => (
            <div key={l} className="rounded-md bg-slate-50 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">{l}</div>
              <div className="font-mono text-[13px] font-semibold">{v}</div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-3">Move stage</div>
          <div className="flex gap-2">
            <Select value={stage} onChange={(e) => setStage(e.target.value as JobStage)}>
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {STAGE[s].label}
                </option>
              ))}
            </Select>
            <Button
              variant="primary"
              disabled={stage === job.stage}
              busy={move.isPending}
              onClick={() => move.mutate({ stage, note: note.trim() || undefined }, { onSuccess: () => setNote('') })}
            >
              Move
            </Button>
          </div>
          <Input className="mt-2" placeholder="Note (optional) - e.g. 'Round 2 booked'" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>

        {(job.contactName || job.contactEmail || job.jdUrl) && (
          <div className="space-y-1 text-[13px]">
            {job.contactName && (
              <div>
                <span className="text-ink-3">Contact:</span> {job.contactName}
                {job.contactEmail && (
                  <a className="ml-1 text-brand" href={`mailto:${job.contactEmail}`}>
                    {job.contactEmail}
                  </a>
                )}
              </div>
            )}
            {job.jdUrl && (
              <a href={job.jdUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand">
                Job description <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
        {job.jdText && (
          <details className="rounded-md bg-slate-50 p-3 text-[12px] text-ink-2">
            <summary className="cursor-pointer font-medium text-ink">JD text</summary>
            <p className="mt-2 whitespace-pre-wrap">{job.jdText}</p>
          </details>
        )}

        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-3">History</div>
          {events.isLoading ? (
            <Spinner className="py-4" />
          ) : (
            <ol className="space-y-2 border-l border-line pl-3">
              {(events.data ?? []).map((e) => (
                <li key={e.id} className="text-[12px]">
                  <span className="font-mono text-ink-3">{longDate(e.occurredAt)}</span> ·{' '}
                  {e.fromStage ? `${STAGE[e.fromStage].label} → ` : 'Added as '}
                  <b>{STAGE[e.toStage].label}</b>
                  {e.note && <div className="text-ink-3">{e.note}</div>}
                </li>
              ))}
              {!events.data?.length && <li className="text-[12px] text-ink-3">No stage changes yet.</li>}
            </ol>
          )}
        </div>
      </div>
    </Sheet>
  );
}

export function PipelinePage() {
  const [q, setQ] = useState('');
  const [region, setRegion] = useState<RemoteRegion | ''>('');
  const [showClosed, setShowClosed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Job | null>(null);
  const [adding, setAdding] = useState<JobStage | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const jobs = useJobs({ q: q || undefined, region: region || undefined });

  const move = useAction((v: { id: string; stage: JobStage }) => api.post(`/jobs/${v.id}/stage`, { stage: v.stage }), {
    invalidate: [['jobs']],
    success: 'Moved',
  });

  const items = jobs.data?.items ?? [];
  const byColumn = useMemo(() => {
    const m = new Map<string, Job[]>();
    for (const c of KANBAN_COLUMNS) m.set(c.id, items.filter((j) => (c.stages as readonly JobStage[]).includes(j.stage)));
    return m;
  }, [items]);
  const closed = items.filter((j) => j.stage === 'rejected' || j.stage === 'withdrawn');
  const open = items.find((j) => j.id === openId) ?? null;

  const drop = (col: KanbanColumnId, e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData('text/job');
    const job = items.find((j) => j.id === id);
    const target = primaryStageFor(col);
    const column = KANBAN_COLUMNS.find((c) => c.id === col)!;
    if (job && !(column.stages as readonly JobStage[]).includes(job.stage)) move.mutate({ id, stage: target });
  };

  return (
    <div>
      <PageHead
        title="Opportunity pipeline"
        sub="Drag cards between columns, or open one to move it and see its history."
        right={
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding('sourced')}>
            Opportunity
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-ink-4" />
          <Input className="pl-8" placeholder="Search company or role" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1">
          {(['', 'global', 'us_overlap', 'eu', 'apac'] as const).map((r) => (
            <button
              key={r || 'all'}
              onClick={() => setRegion(r)}
              className={cx(
                'h-7 rounded-full border px-3 font-mono text-[11px]',
                region === r ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink-2 hover:bg-slate-50',
              )}
            >
              {r ? REMOTE_REGION_LABELS[r] : 'All'}
            </button>
          ))}
        </div>
        <Button variant="ghost" icon={<Archive className="h-4 w-4" />} onClick={() => setShowClosed((v) => !v)}>
          Closed ({closed.length})
        </Button>
      </div>

      {jobs.error && <ErrorBox error={jobs.error} onRetry={() => jobs.refetch()} />}
      {jobs.isLoading ? (
        <Spinner />
      ) : items.length === 0 && !q && !region ? (
        <Empty title="Your pipeline is empty" action={<Button variant="primary" onClick={() => setAdding('sourced')}>Add opportunity</Button>}>
          Add roles you're targeting. Paste the job description so Studio can score and tailor your CV.
        </Empty>
      ) : (
        <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 lg:mx-0 lg:grid lg:grid-cols-6 lg:overflow-visible lg:px-0">
          {KANBAN_COLUMNS.map((c) => {
            const list = byColumn.get(c.id) ?? [];
            return (
              <div
                key={c.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(c.id);
                }}
                onDragLeave={() => setDragOver((d) => (d === c.id ? null : d))}
                onDrop={(e) => drop(c.id, e)}
                className={cx(
                  'flex w-[78vw] shrink-0 snap-start flex-col rounded-lg border bg-slate-100/70 p-2 sm:w-64 lg:w-auto',
                  dragOver === c.id ? 'border-brand bg-brand-soft' : 'border-transparent',
                )}
              >
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">{c.label}</span>
                  <span className="font-mono text-[11px] text-ink-3">{list.length}</span>
                </div>
                <div className="flex min-h-[80px] flex-col gap-2">
                  {list.map((j) => (
                    <JobCard key={j.id} job={j} onOpen={() => setOpenId(j.id)} />
                  ))}
                  <button
                    onClick={() => setAdding(primaryStageFor(c.id))}
                    className="rounded-md border border-dashed border-slate-300 py-1.5 text-[12px] text-ink-3 hover:border-brand hover:text-brand"
                  >
                    + Add
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showClosed && closed.length > 0 && (
        <div className="mt-2">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-3">Closed</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {closed.map((j) => (
              <JobCard key={j.id} job={j} onOpen={() => setOpenId(j.id)} />
            ))}
          </div>
        </div>
      )}

      {open && !editing && <JobDetail job={open} onClose={() => setOpenId(null)} onEdit={() => setEditing(open)} />}
      {editing && <JobForm open job={editing} onClose={() => setEditing(null)} />}
      {adding && <JobForm open defaultStage={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

