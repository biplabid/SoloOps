import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, LayoutList, Pause, Play, Plus, Square, Timer } from 'lucide-react';
import type { PlannerCategory, Task, TimeBlock } from '@soloops/shared';
import { api } from '../lib/api';
import { addDays, clock, isoDate, minutes, shortDate, timeOf } from '../lib/format';
import { CATEGORIES, CATEGORY } from '../lib/meta';
import { timerElapsed, useAction, useJobs, usePlanner } from '../lib/queries';
import { Badge, Button, Card, cx, Empty, ErrorBox, Select, Segmented, Spinner } from '../ui/kit';
import { BlockForm, TaskForm } from '../forms/PlannerForms';

function mondayOf(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y!, m! - 1, d!);
  const dow = (dt.getDay() + 6) % 7; // Mon = 0
  return addDays(iso, -dow);
}

function TimerCard() {
  const today = isoDate();
  const planner = usePlanner({ from: today, to: today, view: 'day' });
  const jobs = useJobs();
  const timer = planner.data?.days[0]?.activeTimer ?? null;
  const fetchedAt = planner.dataUpdatedAt;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timer || timer.pausedAt) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [timer]);

  const [mode, setMode] = useState<'billable' | 'pomodoro'>('billable');
  const [category, setCategory] = useState<PlannerCategory>('client_delivery');
  const [jobId, setJobId] = useState('');

  const start = useAction(
    () =>
      api.post('/planner/timer', {
        mode,
        category,
        jobId: jobId || undefined,
        targetSeconds: mode === 'pomodoro' ? 25 * 60 : undefined,
      }),
    { invalidate: [['planner']], success: 'Timer started' },
  );
  const act = useAction((action: 'pause' | 'resume' | 'stop') => api.post(`/planner/timer/${timer!.id}/action`, { action }), {
    invalidate: [['planner']],
    success: (r: unknown) => ((r as { stoppedAt?: string })?.stoppedAt ? 'Session logged' : ''),
  });

  if (planner.isLoading) return <Card className="h-[148px] animate-pulse bg-rail" />;

  if (timer) {
    const secs = timerElapsed(timer, fetchedAt);
    const job = jobs.data?.items.find((j) => j.id === timer.jobId);
    const done = timer.targetSeconds && secs >= timer.targetSeconds;
    return (
      <div className="rounded-lg border border-rail bg-rail p-4 text-white shadow-lift">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider">
            <span className={cx('h-2 w-2 rounded-full', timer.pausedAt ? 'bg-amber-400' : 'animate-pulse bg-emerald-400')} />
            {timer.pausedAt ? 'Paused' : 'Live session'}
          </span>
          <span className="rounded border border-white/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
            {timer.mode}
            {timer.category ? ` · ${CATEGORY[timer.category].label}` : ''}
          </span>
        </div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-widest text-slate-400">Focused target</div>
            <div className="truncate font-head text-[18px] font-semibold">{job ? `${job.company}: ${job.role}` : timer.note || 'Deep work'}</div>
          </div>
          <div className={cx('font-mono text-[32px] font-semibold leading-none', done ? 'text-amber-300' : 'text-emerald-300')}>{clock(secs)}</div>
        </div>
        {timer.targetSeconds && (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-emerald-400" style={{ width: `${Math.min(100, (secs / timer.targetSeconds) * 100)}%` }} />
          </div>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => act.mutate(timer.pausedAt ? 'resume' : 'pause')}
            disabled={act.isPending}
            className="flex h-9 items-center justify-center gap-2 rounded-md bg-white/10 text-[13px] font-medium hover:bg-white/15"
          >
            {timer.pausedAt ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {timer.pausedAt ? 'Resume' : 'Pause'}
          </button>
          <button
            onClick={() => act.mutate('stop')}
            disabled={act.isPending}
            className="flex h-9 items-center justify-center gap-2 rounded-md bg-brand text-[13px] font-medium hover:bg-brand-dark"
          >
            <Square className="h-4 w-4" /> Stop &amp; log
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-rail bg-rail p-4 text-white">
      <div className="mb-3 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <Timer className="h-4 w-4" /> Start a session
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-9 rounded-md border border-white/15 bg-rail-2 px-2 text-[13px]">
          <option value="billable">Billable</option>
          <option value="pomodoro">Pomodoro 25m</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value as PlannerCategory)} className="h-9 rounded-md border border-white/15 bg-rail-2 px-2 text-[13px]">
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY[c].label}
            </option>
          ))}
        </select>
        <select value={jobId} onChange={(e) => setJobId(e.target.value)} className="h-9 rounded-md border border-white/15 bg-rail-2 px-2 text-[13px]">
          <option value="">No opportunity</option>
          {(jobs.data?.items ?? []).map((j) => (
            <option key={j.id} value={j.id}>
              {j.company}
            </option>
          ))}
        </select>
        <button
          onClick={() => start.mutate(undefined)}
          disabled={start.isPending}
          className="flex h-9 items-center justify-center gap-2 rounded-md bg-brand text-[13px] font-semibold hover:bg-brand-dark"
        >
          <Play className="h-4 w-4" /> Start
        </button>
      </div>
    </div>
  );
}

function BlockRow({ b, onOpen }: { b: TimeBlock; onOpen: () => void }) {
  const setStatus = useAction((status: TimeBlock['status']) => api.patch(`/planner/blocks/${b.id}`, { status }), { invalidate: [['planner']] });
  const done = b.status === 'done';
  return (
    <div className="flex gap-3">
      <div className="w-16 shrink-0 pt-2 text-right">
        <div className="font-mono text-[11px] font-semibold text-ink-2">{timeOf(b.startsAt)}</div>
        <div className="font-mono text-[10px] text-ink-4">{minutes(b.durationMinutes)}</div>
      </div>
      <div className={cx('flex flex-1 items-start gap-2 rounded-md border border-l-4 border-line bg-white p-3 shadow-card', CATEGORY[b.category].border, done && 'opacity-60')}>
        <button className="min-w-0 flex-1 text-left" onClick={onOpen}>
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={CATEGORY[b.category].tone}>{CATEGORY[b.category].label}</Badge>
            {b.billable && <Badge tone="good">Billable</Badge>}
            {b.status === 'skipped' && <Badge tone="bad">Skipped</Badge>}
          </div>
          <div className={cx('font-head text-[14px] font-semibold', done && 'line-through')}>{b.title}</div>
          {b.note && <div className="text-[12px] text-ink-3">{b.note}</div>}
        </button>
        <button onClick={() => setStatus.mutate(done ? 'planned' : 'done')} aria-label={done ? 'Mark not done' : 'Mark done'} className="text-ink-4 hover:text-emerald-600">
          {done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <Circle className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}

function TaskRow({ t, onOpen }: { t: Task; onOpen: () => void }) {
  const toggle = useAction((done: boolean) => api.patch(`/planner/tasks/${t.id}`, { done }), { invalidate: [['planner']] });
  return (
    <div className="flex items-center gap-3 rounded-md border border-line bg-white px-3 py-2.5 shadow-card">
      <input type="checkbox" className="h-4 w-4 accent-[#4F46E5]" checked={t.done} onChange={(e) => toggle.mutate(e.target.checked)} />
      <button className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <div className={cx('truncate text-[13px]', t.done ? 'text-ink-4 line-through' : 'text-ink')}>{t.title}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <Badge tone={CATEGORY[t.category].tone}>{CATEGORY[t.category].label}</Badge>
          {t.dueOn && <span className="font-mono text-[10px] text-ink-3">due {shortDate(t.dueOn)}</span>}
        </div>
      </button>
      {t.estimateMinutes ? <Badge tone="muted">{minutes(t.estimateMinutes)}</Badge> : null}
      {(t.priority === 'urgent' || t.priority === 'high') && <span className={cx('font-bold', t.priority === 'urgent' ? 'text-rose-600' : 'text-amber-600')}>!</span>}
    </div>
  );
}

export function PlannerPage() {
  const [tab, setTab] = useState<'blocks' | 'backlog'>('blocks');
  const [day, setDay] = useState(isoDate());
  const monday = mondayOf(day);
  const planner = usePlanner({ from: monday, to: addDays(monday, 6), view: 'week' });
  const [blockOpen, setBlockOpen] = useState<TimeBlock | 'new' | null>(null);
  const [taskOpen, setTaskOpen] = useState<Task | 'new' | null>(null);
  const [cat, setCat] = useState<PlannerCategory | ''>('');

  const days = planner.data?.days ?? [];
  const selected = days.find((d) => d.date === day);
  const tasks = useMemo(() => {
    const seen = new Map<string, Task>();
    for (const d of days) for (const t of d.tasks) seen.set(t.id, t);
    return [...seen.values()].filter((t) => !cat || t.category === cat);
  }, [days, cat]);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  return (
    <div className="space-y-4">
      <TimerCard />

      <Segmented
        className="w-full"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'blocks', label: 'Calendar blocks' },
          { value: 'backlog', label: `Backlog (${tasks.filter((t) => !t.done).length})` },
        ]}
      />

      {planner.error && <ErrorBox error={planner.error} onRetry={() => planner.refetch()} />}

      {tab === 'blocks' ? (
        <>
          <div className="flex items-center gap-1">
            <Button variant="ghost" onClick={() => setDay(addDays(day, -7))} aria-label="Previous week">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div className="grid flex-1 grid-cols-7 gap-1">
              {week.map((d) => {
                const n = days.find((x) => x.date === d)?.blocks.length ?? 0;
                const dt = new Date(`${d}T00:00`);
                return (
                  <button
                    key={d}
                    onClick={() => setDay(d)}
                    className={cx(
                      'rounded-md py-1.5 text-center',
                      d === day ? 'bg-brand text-white' : d === isoDate() ? 'bg-brand-soft text-brand' : 'bg-white text-ink-2 hover:bg-slate-100',
                    )}
                  >
                    <div className="text-[10px] font-semibold uppercase">{dt.toLocaleDateString('en-IN', { weekday: 'short' })}</div>
                    <div className="font-mono text-[14px] font-semibold">{dt.getDate()}</div>
                    <div className={cx('mx-auto mt-0.5 h-1 w-1 rounded-full', n ? (d === day ? 'bg-white' : 'bg-brand') : 'bg-transparent')} />
                  </button>
                );
              })}
            </div>
            <Button variant="ghost" onClick={() => setDay(addDays(day, 7))} aria-label="Next week">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {selected && (
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ['Planned', selected.totals.plannedMinutes],
                ['Billable', selected.totals.billableMinutes],
                ['Tracked', selected.totals.trackedMinutes],
              ].map(([l, v]) => (
                <div key={l} className="rounded-md border border-line bg-white py-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">{l}</div>
                  <div className="font-mono text-[14px] font-semibold">{minutes(Number(v))}</div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between">
            <h2 className="font-head text-[17px] font-semibold">{new Date(`${day}T00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setBlockOpen('new')}>
              Block
            </Button>
          </div>

          {planner.isLoading ? (
            <Spinner />
          ) : selected?.blocks.length ? (
            <div className="space-y-2.5">
              {selected.blocks.map((b) => (
                <BlockRow key={b.id} b={b} onOpen={() => setBlockOpen(b)} />
              ))}
            </div>
          ) : (
            <Empty title="Nothing scheduled" icon={<LayoutList className="h-6 w-6" />}>
              Time-block client work, job hunting and interview prep so the day has a shape.
            </Empty>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Select className="!w-auto" value={cat} onChange={(e) => setCat(e.target.value as PlannerCategory | '')}>
              <option value="">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY[c].label}
                </option>
              ))}
            </Select>
            <Button variant="primary" className="ml-auto" icon={<Plus className="h-4 w-4" />} onClick={() => setTaskOpen('new')}>
              Task
            </Button>
          </div>
          {planner.isLoading ? (
            <Spinner />
          ) : tasks.length ? (
            <div className="space-y-2">
              {tasks.map((t) => (
                <TaskRow key={t.id} t={t} onOpen={() => setTaskOpen(t)} />
              ))}
            </div>
          ) : (
            <Empty title="Backlog is clear">Capture follow-ups and admin chores here.</Empty>
          )}
        </>
      )}

      {blockOpen && <BlockForm open date={day} block={blockOpen === 'new' ? null : blockOpen} onClose={() => setBlockOpen(null)} />}
      {taskOpen && <TaskForm open task={taskOpen === 'new' ? null : taskOpen} onClose={() => setTaskOpen(null)} />}
    </div>
  );
}
