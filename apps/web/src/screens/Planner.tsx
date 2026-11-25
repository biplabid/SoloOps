import { NewTaskSheet } from '../components/domain/create.tsx';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  type PlannerCategory,
  type PlannerResponse,
  type Task,
  type TimeBlock,
  type TimerSession,
} from '@soloops/shared';
import { PLANNER_CATEGORIES } from '@soloops/tokens';
import {
  CategoryTotals,
  TaskRow,
  TimeBlockCard,
  TimerWidget,
} from '../components/domain/planner.tsx';
import {
  Badge,
  Button,
  Card,
  Caption,
  EmptyState,
  ErrorState,
  SectionHeader,
  SegmentedControl,
  Skeleton,
  cx,
} from '../components/ui/index.tsx';
import { ApiRequestError, api } from '../lib/api.ts';
import { minutes } from '../lib/format.ts';

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Work & Hunt Planner.
 *
 * The timer display ticks locally once a second from the server's
 * elapsedSeconds, so the clock moves smoothly without a request per second.
 * Server state is only refetched on an actual action.
 */
export function Planner() {
  const [taskOpen, setTaskOpen] = useState(false);
  const queryClient = useQueryClient();
  const [view, setView] = useState<'day' | 'week'>('day');
  const [date, setDate] = useState(todayIso());
  const [category, setCategory] = useState<PlannerCategory | 'all'>('all');

  const plannerQuery = useQuery({
    queryKey: ['planner', view, date, category],
    queryFn: () =>
      api.get<PlannerResponse>(API_ROUTES.planner, {
        view,
        from: date,
        category: category === 'all' ? undefined : category,
      }),
  });

  const day = plannerQuery.data?.days.find((d) => d.date === date) ?? plannerQuery.data?.days[0];
  const timer = day?.activeTimer ?? null;

  // Local tick so the clock advances between requests.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!timer || timer.pausedAt !== null) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [timer?.id, timer?.pausedAt]);

  // Reset the tick whenever the server hands back a fresh session.
  useEffect(() => {
    setTick(0);
  }, [timer?.id, timer?.elapsedSeconds, timer?.pausedAt]);

  const elapsed = (timer?.elapsedSeconds ?? 0) + (timer && timer.pausedAt === null ? tick : 0);

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['planner'] });

  const startTimer = useMutation({
    mutationFn: (payload: { timeBlockId?: string; note?: string; category?: PlannerCategory }) =>
      api.post<TimerSession>(`${API_ROUTES.planner}/timer`, { mode: 'billable', ...payload }),
    onSuccess: invalidate,
  });

  const timerAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'pause' | 'resume' | 'stop' }) =>
      api.post<TimerSession>(`${API_ROUTES.planner}/timer/${id}/action`, { action }),
    onSuccess: invalidate,
  });

  const updateBlock = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TimeBlock['status'] }) =>
      api.patch<TimeBlock>(`${API_ROUTES.planner}/blocks/${id}`, { status }),
    onSuccess: invalidate,
  });

  const toggleTask = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      api.patch<Task>(`${API_ROUTES.planner}/tasks/${id}`, { done }),
    onSuccess: invalidate,
  });

  // Seven-day strip centred on today.
  const dayStrip = Array.from({ length: 7 }, (_, index) => {
    const d = new Date();
    d.setDate(d.getDate() + index - 2);
    return d.toISOString().slice(0, 10);
  });

  return (
    <div className="flex flex-col gap-space-md">
      <TimerWidget
        session={timer}
        elapsed={elapsed}
        busy={startTimer.isPending || timerAction.isPending}
        onStart={() => startTimer.mutate({})}
        onPause={() => timer && timerAction.mutate({ id: timer.id, action: 'pause' })}
        onResume={() => timer && timerAction.mutate({ id: timer.id, action: 'resume' })}
        onStop={() => timer && timerAction.mutate({ id: timer.id, action: 'stop' })}
      />

      {startTimer.isError ? (
        <ErrorState
          message={
            startTimer.error instanceof ApiRequestError
              ? startTimer.error.message
              : 'Could not start the timer.'
          }
        />
      ) : null}

      <div className="flex items-center justify-between gap-space-sm">
        <SegmentedControl
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ]}
          value={view}
          onChange={setView}
        />
        {day ? (
          <div className="flex items-center gap-1 shrink-0">
            <Badge tone="neutral">{minutes(day.totals.plannedMinutes)} planned</Badge>
            <Badge tone="success">{minutes(day.totals.billableMinutes)} billable</Badge>
          </div>
        ) : null}
      </div>

      {/* Day selector strip */}
      <div className="flex items-center gap-space-xs overflow-x-auto no-scrollbar">
        {dayStrip.map((iso) => {
          const d = new Date(`${iso}T00:00:00`);
          const isToday = iso === todayIso();
          const selected = iso === date;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => setDate(iso)}
              className={cx(
                'shrink-0 flex flex-col items-center justify-center w-12 h-14 rounded-xl transition-all',
                selected
                  ? 'bg-primary-container text-on-primary shadow-primary'
                  : 'bg-surface-container-lowest text-on-surface shadow-sm hover:bg-surface-container-low',
              )}
            >
              <span className="font-label-ui text-label-ui uppercase opacity-70">
                {d.toLocaleDateString('en-IN', { weekday: 'short' })}
              </span>
              <span className="font-label-mono-md text-label-mono-md font-semibold tnum">
                {d.getDate()}
              </span>
              {isToday && !selected ? (
                <span className="w-1 h-1 rounded-full bg-primary" />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Category filter */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
        {[{ id: 'all', label: 'All' }, ...PLANNER_CATEGORIES].map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setCategory(option.id as PlannerCategory | 'all')}
            className={cx(
              'shrink-0 px-space-sm py-1 rounded-lg font-label-ui text-label-ui transition-all',
              category === option.id
                ? 'bg-primary-container text-on-primary font-semibold'
                : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      {/* Time blocks */}
      {plannerQuery.isPending ? (
        <div className="space-y-space-sm">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : plannerQuery.isError ? (
        <ErrorState
          message={
            plannerQuery.error instanceof ApiRequestError
              ? plannerQuery.error.message
              : 'Could not load the planner.'
          }
          onRetry={() => void plannerQuery.refetch()}
        />
      ) : view === 'week' ? (
        <div className="space-y-space-md">
          {(plannerQuery.data?.days ?? []).map((d) => (
            <div key={d.date} className="space-y-space-sm">
              <div className="flex items-center justify-between">
                <Caption>
                  {new Date(`${d.date}T00:00:00`).toLocaleDateString('en-IN', {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'short',
                  })}
                </Caption>
                <span className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
                  {minutes(d.totals.plannedMinutes)}
                </span>
              </div>
              {d.blocks.length === 0 ? (
                <p className="font-body-sm text-body-sm text-on-surface-variant">Nothing planned.</p>
              ) : (
                d.blocks.map((block) => (
                  <TimeBlockCard
                    key={block.id}
                    block={block}
                    onToggleStatus={(b) =>
                      updateBlock.mutate({
                        id: b.id,
                        status: b.status === 'done' ? 'planned' : 'done',
                      })
                    }
                    onStartTimer={(b) =>
                      startTimer.mutate({
                        timeBlockId: b.id,
                        note: b.title,
                        category: b.category,
                      })
                    }
                  />
                ))
              )}
            </div>
          ))}
        </div>
      ) : (day?.blocks.length ?? 0) === 0 ? (
        <EmptyState
          icon="event_available"
          title="Nothing time-blocked"
          detail="Blocks you schedule appear here with a category accent and a duration badge."
        />
      ) : (
        <div className="space-y-space-sm">
          {(day?.blocks ?? []).map((block) => (
            <TimeBlockCard
              key={block.id}
              block={block}
              onToggleStatus={(b) =>
                updateBlock.mutate({ id: b.id, status: b.status === 'done' ? 'planned' : 'done' })
              }
              onStartTimer={(b) =>
                startTimer.mutate({ timeBlockId: b.id, note: b.title, category: b.category })
              }
            />
          ))}
        </div>
      )}

      {day && day.totals.byCategory.length > 0 ? (
        <CategoryTotals totals={day.totals.byCategory} />
      ) : null}

      {/* Backlog */}
      <Card>
        <SectionHeader
          title="Backlog"
          meta={`${(day?.tasks ?? []).filter((t) => !t.done).length} open`}
          action={
            <Button icon="add" onClick={() => setTaskOpen(true)}>
              Add task
            </Button>
          }
        />
        {(day?.tasks ?? []).length === 0 ? (
          <EmptyState icon="checklist" title="Backlog is clear" />
        ) : (
          <div className="divide-y divide-outline-variant/40">
            {(day?.tasks ?? []).map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onToggle={(t) => toggleTask.mutate({ id: t.id, done: !t.done })}
              />
            ))}
          </div>
        )}
      </Card>
      <NewTaskSheet open={taskOpen} onClose={() => setTaskOpen(false)} />
    </div>
  );
}
