import { PLANNER_CATEGORIES } from '@soloops/tokens';
import type { PlannerCategory, Task, TimeBlock, TimerSession } from '@soloops/shared';
import { duration, label, minutes, timeOfDay } from '../../lib/format.ts';
import { Badge, Button, Card, Caption, Icon, cx, type Semantic } from '../ui/index.tsx';

/** Left accent border colour per category (DESIGN.md section 5.4). */
const CATEGORY_BORDER: Record<PlannerCategory, string> = {
  job_hunt: 'border-l-cat-job-hunt',
  client_delivery: 'border-l-cat-client-delivery',
  interview_prep: 'border-l-cat-interview-prep',
  admin_tax: 'border-l-cat-admin-tax',
};

const CATEGORY_CHIP: Record<PlannerCategory, string> = {
  job_hunt: 'bg-primary-fixed text-primary',
  client_delivery: 'bg-success-subtle text-success-fg',
  interview_prep: 'bg-warning-subtle text-warning-fg',
  admin_tax: 'bg-info-subtle text-info-fg',
};

export function CategoryChip({ category }: { category: PlannerCategory }) {
  const meta = PLANNER_CATEGORIES.find((c) => c.id === category);
  return (
    <span
      className={cx(
        'inline-flex items-center px-1.5 py-0.5 rounded-lg',
        'font-label-mono-xs text-label-mono-xs font-semibold whitespace-nowrap',
        CATEGORY_CHIP[category],
      )}
    >
      [{meta?.label ?? label(category)}]
    </span>
  );
}

/** Time-blocked calendar item with the accent border and a duration badge. */
export function TimeBlockCard({
  block,
  onToggleStatus,
  onStartTimer,
}: {
  block: TimeBlock;
  onToggleStatus?: (block: TimeBlock) => void;
  onStartTimer?: (block: TimeBlock) => void;
}) {
  const inProgress = block.status === 'in_progress';
  const done = block.status === 'done';

  return (
    <div
      className={cx(
        'flex items-start gap-space-sm bg-surface-container-lowest rounded-xl shadow-sm',
        'border-l-4 p-space-md transition-all',
        CATEGORY_BORDER[block.category],
        inProgress ? 'ring-1 ring-primary-container/40' : '',
        done ? 'opacity-60' : '',
      )}
    >
      <div className="w-14 shrink-0">
        <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface tnum">
          {timeOfDay(block.startsAt)}
        </div>
        <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
          {minutes(block.durationMinutes)}
        </div>
      </div>

      <div className="flex-1 min-w-0">
        <div
          className={cx(
            'font-body-md text-body-md text-on-surface',
            done ? 'line-through' : 'font-medium',
          )}
        >
          {block.title}
        </div>
        <div className="flex items-center gap-1 mt-1 flex-wrap">
          <CategoryChip category={block.category} />
          {block.billable ? (
            <Badge tone="success" icon="payments">
              Billable
            </Badge>
          ) : null}
          {inProgress ? (
            <Badge tone="primary" dot>
              In progress
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-1 shrink-0">
        {onToggleStatus ? (
          <button
            type="button"
            aria-label={done ? `Reopen ${block.title}` : `Mark ${block.title} done`}
            onClick={() => onToggleStatus(block)}
            className={cx(
              'flex items-center justify-center w-7 h-7 rounded-lg transition-colors',
              done
                ? 'bg-success text-white'
                : 'bg-surface-container text-on-surface-variant hover:text-on-surface',
            )}
          >
            <Icon name={done ? 'check' : 'check_circle'} size={15} />
          </button>
        ) : null}
        {onStartTimer && block.billable && !done ? (
          <button
            type="button"
            aria-label={`Start timer for ${block.title}`}
            onClick={() => onStartTimer(block)}
            className="flex items-center justify-center w-7 h-7 rounded-lg bg-primary-fixed text-primary hover:brightness-95 transition-all"
          >
            <Icon name="play_arrow" size={15} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Live Pomodoro / billable timer widget, on the dark slate surface. */
export function TimerWidget({
  session,
  elapsed,
  onStart,
  onPause,
  onResume,
  onStop,
  busy,
}: {
  session: TimerSession | null;
  /** Ticked client-side so the display moves without polling the API. */
  elapsed: number;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  busy?: boolean;
}) {
  const running = session !== null && session.pausedAt === null;
  const target = session?.targetSeconds ?? null;
  const progress = target ? Math.min(100, (elapsed / target) * 100) : null;

  return (
    <div className="bg-slate-dark rounded-xl p-space-md text-white">
      <div className="flex items-center justify-between gap-space-sm">
        <div className="min-w-0">
          <div className="flex items-center gap-space-xs">
            <span
              className={cx(
                'w-2 h-2 rounded-full shrink-0',
                running ? 'bg-success animate-pulse' : session ? 'bg-warning' : 'bg-white/30',
              )}
            />
            <span className="font-label-ui text-label-ui uppercase tracking-wider text-white/70 truncate">
              {session
                ? `${label(session.mode)}${session.pausedAt ? ' (paused)' : ''}`
                : 'Timer idle'}
            </span>
          </div>
          <div className="font-metric-display text-metric-display text-white tnum mt-0.5">
            {duration(elapsed)}
          </div>
          {session?.note ? (
            <div className="font-body-sm text-body-sm text-white/60 truncate">{session.note}</div>
          ) : null}
        </div>

        <div className="flex items-center gap-space-xs shrink-0">
          {session === null ? (
            <Button variant="primary" icon="play_arrow" onClick={onStart} loading={busy}>
              Start
            </Button>
          ) : (
            <>
              <button
                type="button"
                aria-label={running ? 'Pause timer' : 'Resume timer'}
                onClick={running ? onPause : onResume}
                disabled={busy}
                className="flex items-center justify-center w-9 h-9 rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors disabled:opacity-50"
              >
                <Icon name={running ? 'pause' : 'play_arrow'} size={18} />
              </button>
              <button
                type="button"
                aria-label="Stop timer"
                onClick={onStop}
                disabled={busy}
                className="flex items-center justify-center w-9 h-9 rounded-lg bg-danger text-white hover:brightness-95 transition-all disabled:opacity-50"
              >
                <Icon name="stop" size={18} />
              </button>
            </>
          )}
        </div>
      </div>

      {progress !== null ? (
        <div className="mt-space-sm h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
          <div
            className="h-full bg-success rounded-full transition-[width] duration-1000"
            style={{ width: `${progress}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Checkable backlog task row. */
export function TaskRow({
  task,
  onToggle,
}: {
  task: Task;
  onToggle?: (task: Task) => void;
}) {
  const priorityTone: Record<Task['priority'], Semantic> = {
    low: 'neutral',
    normal: 'neutral',
    high: 'warning',
    urgent: 'danger',
  };
  const overdue = task.dueOn !== null && !task.done && Date.parse(task.dueOn) < Date.now();

  return (
    <div className="flex items-center gap-space-sm py-space-xs">
      <button
        type="button"
        role="checkbox"
        aria-checked={task.done}
        aria-label={task.title}
        onClick={() => onToggle?.(task)}
        className={cx(
          'flex items-center justify-center w-5 h-5 rounded shrink-0 transition-colors border',
          task.done
            ? 'bg-success border-success text-white'
            : 'border-outline bg-surface-container-lowest hover:border-primary',
        )}
      >
        {task.done ? <Icon name="check" size={13} /> : null}
      </button>

      <div className="flex-1 min-w-0">
        <div
          className={cx(
            'font-body-md text-body-md truncate',
            task.done ? 'line-through text-on-surface-variant' : 'text-on-surface',
          )}
        >
          {task.title}
        </div>
        <div className="flex items-center gap-1 mt-0.5">
          <CategoryChip category={task.category} />
          {task.priority !== 'normal' && task.priority !== 'low' ? (
            <Badge tone={priorityTone[task.priority]}>{label(task.priority)}</Badge>
          ) : null}
          {overdue ? <Badge tone="danger" icon="event_busy">Overdue</Badge> : null}
        </div>
      </div>
    </div>
  );
}

/** Per-category minute totals for the day. */
export function CategoryTotals({
  totals,
}: {
  totals: Array<{ category: PlannerCategory; minutes: number }>;
}) {
  if (totals.length === 0) return null;
  return (
    <Card className="space-y-space-xs">
      <Caption>Time by category</Caption>
      {totals
        .slice()
        .sort((a, b) => b.minutes - a.minutes)
        .map((t) => (
          <div key={t.category} className="flex items-center justify-between gap-space-sm">
            <CategoryChip category={t.category} />
            <span className="font-label-mono-md text-label-mono-md text-on-surface tnum">
              {minutes(t.minutes)}
            </span>
          </div>
        ))}
    </Card>
  );
}
