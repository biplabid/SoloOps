import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  KANBAN_COLUMNS,
  primaryStageFor,
  type Job,
  type JobStage,
  type KanbanColumnId,
} from '@soloops/shared';
import { money } from '../../lib/format.ts';
import { Badge, Caption, Icon, cx } from '../ui/index.tsx';
import { AtsBadge } from './pipeline.tsx';

/**
 * The Kanban board from the design spec: six columns, drag to move a stage.
 *
 * Columns are not one-to-one with stages -- Interviewing holds both
 * `screening` and `interviewing` -- so a card's column is looked up by which
 * column claims its stage, and a drop maps back to that column's primary
 * stage. See KANBAN_COLUMNS.
 *
 * Drag and drop is native HTML5 rather than a library: the interaction is one
 * draggable element onto six targets, and a dependency for that would be
 * larger than the code. Every column is also a plain select on the card, so
 * the board stays usable by keyboard and on touch, where dragging is awkward.
 */
/**
 * Below this the board stops shrinking and the page scrolls instead. Kept
 * low on purpose: on a short laptop window at 150% scaling the header and
 * filters leave only ~300px, and a higher floor pushed the horizontal
 * scrollbar below the fold -- the exact thing the cap exists to prevent.
 * 200px still shows a full card plus the column header.
 */
const MIN_BOARD_HEIGHT = 200;

/**
 * Caps the element's height so its bottom edge lands at the bottom of the
 * viewport (less whatever the page renders beneath it). The board then
 * scrolls vertically inside itself, which keeps its horizontal scrollbar on
 * screen instead of below a long column the user has to scroll past first.
 */
function useFitToViewport(ref: RefObject<HTMLElement>) {
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const top = rect.top + window.scrollY;
      // Content below the board (card padding, page padding, the mobile tab
      // bar's spacer). Independent of the board's own height, so applying
      // the cap does not change the next measurement.
      const below = document.documentElement.scrollHeight - (top + rect.height);
      const next = Math.max(MIN_BOARD_HEIGHT, Math.floor(window.innerHeight - top - below));
      setMaxHeight((prev) => (prev !== undefined && Math.abs(prev - next) < 2 ? prev : next));
    };
    measure();
    // Filters wrapping, the header resizing, or the window changing all move
    // the board's top edge.
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref]);

  return maxHeight;
}

export function KanbanBoard({
  jobs,
  onMove,
  onOpen,
  movingId,
}: {
  jobs: Job[];
  onMove: (job: Job, stage: JobStage) => void;
  onOpen: (job: Job) => void;
  movingId?: string | null;
}) {
  const [dragging, setDragging] = useState<Job | null>(null);
  const [over, setOver] = useState<KanbanColumnId | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const maxHeight = useFitToViewport(scroller);

  const columnOf = (stage: JobStage) =>
    KANBAN_COLUMNS.find((c) => (c.stages as readonly JobStage[]).includes(stage))?.id ?? null;

  return (
    // The scrollbar is deliberately visible: hidden, a mouse user had no way
    // to reach the columns past the viewport edge. The height cap keeps it
    // pinned near the bottom of the window (see useFitToViewport).
    <div
      ref={scroller}
      style={{ maxHeight }}
      className="-mx-margin md:mx-0 overflow-auto [scrollbar-width:thin]"
    >
      <div className="flex gap-space-sm px-margin md:px-0 min-w-max pb-space-sm">
        {KANBAN_COLUMNS.map((column) => {
          const cards = jobs.filter((j) => columnOf(j.stage) === column.id);
          const value = cards.reduce((sum, j) => sum + (j.expectedValueUsdMinor ?? 0), 0);
          const isTarget = over === column.id;

          return (
            <section
              key={column.id}
              onDragOver={(e) => {
                // Without preventDefault the browser refuses the drop.
                e.preventDefault();
                setOver(column.id);
              }}
              onDragLeave={() => setOver((c) => (c === column.id ? null : c))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const job = dragging;
                setDragging(null);
                if (!job) return;
                const stage = primaryStageFor(column.id);
                // A drop onto the column the card already sits in is a no-op,
                // not a stage event -- logging it would pollute the funnel
                // velocity history with transitions that never happened.
                if (columnOf(job.stage) === column.id) return;
                onMove(job, stage);
              }}
              className={cx(
                'w-[264px] shrink-0 rounded-xl border p-space-sm transition-colors',
                isTarget
                  ? 'border-primary bg-primary-container/10'
                  : 'border-outline-variant bg-surface-container-lowest',
              )}
            >
              <header className="flex items-baseline justify-between gap-2 mb-space-sm px-0.5">
                <h3 className="font-label-ui text-label-ui uppercase tracking-wider text-on-surface-variant">
                  {column.label}
                </h3>
                <span className="font-label-mono-xs text-label-mono-xs text-outline tnum">
                  {cards.length}
                </span>
              </header>

              {value > 0 ? (
                <Caption className="px-0.5 -mt-1 mb-space-sm tnum">
                  {money(value, 'USD')} weighted
                </Caption>
              ) : null}

              <div className="space-y-space-xs min-h-[72px]">
                {cards.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-outline-variant px-2 py-6 text-center text-[11px] text-outline">
                    {isTarget ? 'Drop here' : 'Empty'}
                  </p>
                ) : (
                  cards.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      busy={movingId === job.id}
                      onOpen={() => onOpen(job)}
                      onDragStart={() => setDragging(job)}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      onMoveTo={(columnId) => onMove(job, primaryStageFor(columnId))}
                      currentColumn={columnOf(job.stage)}
                    />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Compensation as the spec writes it: "$80-$100/hr", or a single rate. */
function compLabel(job: Job): string | null {
  if (!job.rate) return null;
  const period = job.ratePeriod ? `/${job.ratePeriod === 'hour' ? 'hr' : job.ratePeriod}` : '';
  const low = money(job.rate.minor, job.rate.currency);
  if (job.rateMaxMinor && job.rateMaxMinor > job.rate.minor) {
    // Only the number on the top end: "$80-$100/hr", not "$80-$100 USD/hr".
    const high = (job.rateMaxMinor / 100).toLocaleString('en-US', { maximumFractionDigits: 0 });
    return `${low}-${high}${period}`;
  }
  return `${low}${period}`;
}

function JobCard({
  job,
  busy,
  onOpen,
  onDragStart,
  onDragEnd,
  onMoveTo,
  currentColumn,
}: {
  job: Job;
  busy: boolean;
  onOpen: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onMoveTo: (columnId: KanbanColumnId) => void;
  currentColumn: KanbanColumnId | null;
}) {
  const comp = compLabel(job);

  return (
    <article
      draggable
      onDragStart={(e) => {
        // Firefox will not start a drag without data on the transfer.
        e.dataTransfer.setData('text/plain', job.id);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cx(
        // `relative` anchors the card's sr-only label. Without a positioned
        // ancestor it resolved against the page, escaped the board's scroll
        // container and widened the whole document by the board's overflow.
        'relative group rounded-lg border border-outline-variant bg-surface p-space-sm shadow-card cursor-grab active:cursor-grabbing',
        busy && 'opacity-60',
      )}
    >
      <div className="flex items-start gap-2">
        {/* Logo placeholder: the initial, which is all we have without
            fetching third-party favicons. */}
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-container text-[11px] font-semibold text-on-surface-variant">
          {job.company.slice(0, 1).toUpperCase()}
        </span>
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <p className="truncate font-body-md text-body-md text-on-surface">{job.role}</p>
          <p className="truncate font-body-sm text-body-sm text-on-surface-variant">
            {job.company}
          </p>
        </button>
        {job.atsScore !== null ? <AtsBadge score={job.atsScore} /> : null}
      </div>

      {comp || job.cvVersionTag || job.nextActionAt ? (
        <div className="mt-space-xs flex flex-wrap items-center gap-1">
          {comp ? (
            <span className="font-label-mono-xs text-label-mono-xs text-on-surface tnum">
              {comp}
            </span>
          ) : null}
          {job.cvVersionTag ? (
            <Badge tone="primary" icon="description">
              {job.cvVersionTag}
            </Badge>
          ) : null}
          {job.nextActionAt ? (
            <Badge tone="warning" icon="event">
              {new Date(job.nextActionAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })}
            </Badge>
          ) : null}
        </div>
      ) : null}

      {/* Keyboard and touch path for the same move the drag performs. */}
      <label className="mt-space-xs flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <Icon name="drag_indicator" size={14} className="text-outline" />
        <span className="sr-only">Move {job.role} to column</span>
        <select
          value={currentColumn ?? ''}
          disabled={busy}
          onChange={(e) => onMoveTo(e.target.value as KanbanColumnId)}
          className="w-full rounded-md border border-outline-variant bg-surface-container-lowest px-1.5 py-0.5 text-[11px] text-on-surface-variant"
        >
          {currentColumn === null ? <option value="">{job.stage}</option> : null}
          {KANBAN_COLUMNS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
    </article>
  );
}
