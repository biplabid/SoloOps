import { atsBand, type Job, type JobStage } from '@soloops/shared';
import { daysUntil, label, money, shortDate } from '../../lib/format.ts';
import { Badge, Icon, cx, type Semantic } from '../ui/index.tsx';

const STAGE_TONE: Record<JobStage, Semantic> = {
  sourced: 'neutral',
  cv_tailored: 'primary',
  applied: 'info',
  screening: 'primary',
  interviewing: 'warning',
  offer: 'success',
  contracted: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

/** ATS bands from DESIGN.md: >=85 emerald, 70-84 amber, <70 rose. */
export function AtsBadge({ score }: { score: number | null }) {
  if (score === null) return <Badge tone="neutral">No scan</Badge>;
  const band = atsBand(score);
  const tone: Semantic = band === 'strong' ? 'success' : band === 'moderate' ? 'warning' : 'danger';
  return <Badge tone={tone}>{score}% ATS</Badge>;
}

/**
 * Double-line ledger row (DESIGN.md section 5.5): company and role on top,
 * rate, stage and compliance chips beneath.
 */
export function OpportunityRow({
  job,
  displayCurrency,
  convert,
  onClick,
}: {
  job: Job;
  displayCurrency: string;
  convert: (usdMinor: number) => number;
  onClick?: (job: Job) => void;
}) {
  const initials = job.company
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  const overdueAction =
    job.nextActionAt !== null && Date.parse(job.nextActionAt) < Date.now();

  return (
    <button
      type="button"
      onClick={() => onClick?.(job)}
      disabled={!onClick}
      className={cx(
        'w-full flex items-center gap-space-sm py-space-sm text-left transition-colors',
        onClick ? 'hover:bg-surface-container-low rounded-lg px-space-xs -mx-space-xs' : '',
      )}
    >
      <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-primary-fixed text-primary shrink-0 font-label-ui text-label-ui font-semibold">
        {initials || <Icon name="business" size={16} />}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-space-xs">
          <span className="font-body-md text-body-md font-semibold text-on-surface truncate">
            {job.company}
          </span>
          {job.remote ? (
            <Icon name="public" size={12} className="text-on-surface-variant shrink-0" />
          ) : null}
        </div>
        <div className="font-body-sm text-body-sm text-on-surface-variant truncate">
          {job.role}
        </div>
        <div className="flex items-center gap-1 mt-1 flex-wrap">
          <Badge tone={STAGE_TONE[job.stage]} dot>
            {label(job.stage)}
          </Badge>
          <AtsBadge score={job.atsScore} />
          {job.nextActionAt ? (
            <Badge tone={overdueAction ? 'danger' : 'neutral'} icon="schedule">
              {daysUntil(job.nextActionAt)}
            </Badge>
          ) : null}
        </div>
      </div>

      <div className="text-right shrink-0">
        <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface tnum">
          {job.rate
            ? `${money(job.rate.minor, job.rate.currency)}/${job.ratePeriod ?? 'hr'}`
            : '—'}
        </div>
        {job.expectedValueUsdMinor !== null ? (
          <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
            {money(convert(job.expectedValueUsdMinor), displayCurrency, { compact: true })} est
          </div>
        ) : null}
        <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
          {job.probability}% {'·'} {shortDate(job.appliedAt)}
        </div>
      </div>
    </button>
  );
}

/** High-priority checklist item on the Command Center. */
export function ActionItem({
  title,
  detail,
  tone = 'primary',
  icon = 'bolt',
  onAct,
  actLabel = 'Open',
  onComplete,
  completing,
}: {
  title: string;
  detail: string;
  tone?: Semantic;
  icon?: string;
  onAct?: () => void;
  actLabel?: string;
  /**
   * Makes the row tickable. Only supplied for items the user can actually
   * finish from here -- a follow-up or a task. Paying advance tax is not one
   * of them, and offering a checkbox for it would invite marking a statutory
   * obligation done without doing it.
   */
  onComplete?: () => void;
  completing?: boolean;
}) {
  const accent: Record<Semantic, string> = {
    neutral: 'bg-surface-container-high text-on-surface-variant',
    primary: 'bg-primary-fixed text-primary',
    success: 'bg-success-subtle text-success-fg',
    warning: 'bg-warning-subtle text-warning-fg',
    danger: 'bg-danger-subtle text-danger-fg',
    info: 'bg-info-subtle text-info-fg',
  };

  return (
    <div className="flex items-center gap-space-sm py-space-xs">
      {onComplete ? (
        <button
          type="button"
          onClick={onComplete}
          disabled={completing}
          aria-label={`Mark done: ${title}`}
          className={cx(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors',
            completing
              ? 'border-success bg-success text-white'
              : 'border-outline text-transparent hover:border-success hover:text-success/40',
          )}
        >
          <Icon name="check" size={14} />
        </button>
      ) : null}
      <div
        className={cx(
          'flex items-center justify-center w-7 h-7 rounded-lg shrink-0',
          accent[tone],
        )}
      >
        <Icon name={icon} size={15} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-body-md text-body-md text-on-surface truncate">{title}</div>
        <div className="font-body-sm text-body-sm text-on-surface-variant truncate">{detail}</div>
      </div>
      {onAct ? (
        <button
          type="button"
          onClick={onAct}
          className="font-label-ui text-label-ui uppercase tracking-wide text-primary shrink-0 px-space-xs py-1 rounded-lg hover:bg-primary-fixed transition-colors"
        >
          {actLabel}
        </button>
      ) : null}
    </div>
  );
}
