import { atsBand, type CvTailorResponse, type KeywordMatch } from '@soloops/shared';
import { Badge, Caption, Icon, cx, type Semantic } from '../ui/index.tsx';

/** Radial ATS gauge from the Studio header. Pure SVG, no chart dependency. */
export function AtsGauge({
  score,
  projected,
  size = 92,
}: {
  score: number;
  projected?: number;
  size?: number;
}) {
  const band = atsBand(score);
  const stroke =
    band === 'strong' ? 'var(--success)' : band === 'moderate' ? 'var(--warning)' : 'var(--danger)';

  const radius = size / 2 - 8;
  const circumference = 2 * Math.PI * radius;
  // Three quarters of a turn, starting bottom-left, like the Stitch design.
  const arc = 0.75;
  const dash = (score / 100) * circumference * arc;
  const projectedDash =
    projected !== undefined && projected > score ? (projected / 100) * circumference * arc : null;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-[135deg]">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--surface-container)"
          strokeWidth={8}
          strokeDasharray={`${circumference * arc} ${circumference}`}
          strokeLinecap="round"
        />
        {projectedDash !== null ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeOpacity={0.28}
            strokeWidth={8}
            strokeDasharray={`${projectedDash} ${circumference}`}
            strokeLinecap="round"
          />
        ) : null}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={stroke}
          strokeWidth={8}
          strokeDasharray={`${dash} ${circumference}`}
          strokeLinecap="round"
          className="transition-all duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-metric-display-mobile text-metric-display-mobile text-on-surface tnum leading-none">
          {score}%
        </span>
        <span className="font-label-ui text-label-ui uppercase tracking-wider text-on-surface-variant">
          ATS
        </span>
      </div>
    </div>
  );
}

const KEYWORD_TONE: Record<KeywordMatch['status'], Semantic> = {
  matched: 'success',
  weak: 'warning',
  missing: 'danger',
};

/**
 * Keyword alignment chip (DESIGN.md section 5.3). A missing or weak term gets
 * a "+" affordance that queues it for injection on the next tailor run.
 */
export function KeywordChip({
  keyword,
  queued,
  onInject,
}: {
  keyword: KeywordMatch;
  queued?: boolean;
  onInject?: (term: string) => void;
}) {
  const tone = KEYWORD_TONE[keyword.status];
  const canInject = keyword.status !== 'matched' && onInject !== undefined;

  const toneClass: Record<Semantic, string> = {
    neutral: 'bg-surface-container text-on-surface-variant',
    primary: 'bg-primary-fixed text-primary',
    success: 'bg-success-subtle text-success-fg',
    warning: 'bg-warning-subtle text-warning-fg',
    danger: 'bg-danger-subtle text-danger-fg',
    info: 'bg-info-subtle text-info-fg',
  };

  return (
    <button
      type="button"
      disabled={!canInject}
      onClick={() => canInject && onInject(keyword.keyword)}
      title={`Appears ${keyword.occurrencesInJd}x in the JD${
        keyword.status === 'matched' ? ' - evidenced in your CV' : ''
      }`}
      className={cx(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg transition-all',
        'font-label-mono-xs text-label-mono-xs font-medium',
        toneClass[tone],
        canInject ? 'hover:brightness-95 active:scale-95' : 'cursor-default',
        queued ? 'ring-2 ring-primary ring-offset-1' : '',
      )}
    >
      {keyword.status === 'matched' ? (
        <Icon name="check" size={12} />
      ) : queued ? (
        <Icon name="playlist_add_check" size={12} />
      ) : canInject ? (
        <Icon name="add" size={12} />
      ) : null}
      <span className="truncate max-w-[14ch]">{keyword.keyword}</span>
    </button>
  );
}

/** Pass / partial / gap verdict rows under the keyword matrix. */
export function FitIndicators({ indicators }: { indicators: CvTailorResponse['fitIndicators'] }) {
  const config = {
    pass: { tone: 'success' as Semantic, icon: 'check_circle' },
    partial: { tone: 'warning' as Semantic, icon: 'error' },
    gap: { tone: 'danger' as Semantic, icon: 'cancel' },
  };
  const iconColor: Record<Semantic, string> = {
    neutral: 'text-on-surface-variant',
    primary: 'text-primary',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
    info: 'text-info',
  };

  return (
    <div className="space-y-space-xs">
      {indicators.map((indicator) => {
        const c = config[indicator.verdict];
        return (
          <div key={indicator.label} className="flex items-start gap-space-sm">
            <Icon name={c.icon} size={16} className={cx('shrink-0 mt-0.5', iconColor[c.tone])} />
            <div className="min-w-0">
              <div className="font-body-md text-body-md text-on-surface">{indicator.label}</div>
              <div className="font-body-sm text-body-sm text-on-surface-variant">
                {indicator.detail}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Modular CV block toggle: the per-item switch in the builder. */
export function CvBlockToggle({
  title,
  organisation,
  enabled,
  relevance,
  onToggle,
}: {
  title: string;
  organisation: string | null;
  enabled: boolean;
  relevance?: number;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center gap-space-sm py-space-xs">
      <div className="flex-1 min-w-0">
        <div className="font-body-md text-body-md text-on-surface truncate">{title}</div>
        <div className="font-body-sm text-body-sm text-on-surface-variant truncate">
          {organisation ?? 'Personal'}
        </div>
      </div>
      {relevance !== undefined ? (
        <Badge tone={relevance >= 0.3 ? 'success' : relevance >= 0.15 ? 'warning' : 'neutral'}>
          {Math.round(relevance * 100)}% fit
        </Badge>
      ) : null}
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`Include ${title}`}
        onClick={onToggle}
        className={cx(
          'relative w-10 h-6 rounded-full transition-colors shrink-0',
          enabled ? 'bg-primary-container' : 'bg-surface-container-high',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform',
            enabled ? 'translate-x-[1.125rem]' : 'translate-x-0.5',
          )}
        />
      </button>
    </div>
  );
}

/** Live A4 mini-preview of the tailored CV. */
export function CvPreview({
  name,
  headline,
  summary,
  blocks,
}: {
  name: string;
  headline: string;
  summary: string;
  blocks: CvTailorResponse['tailoredBlocks'];
}) {
  return (
    <div className="bg-white rounded-lg shadow-sm border border-outline-variant/50 p-space-md aspect-[1/1.414] overflow-hidden">
      <div className="scale-[0.92] origin-top-left w-[108%]">
        <div className="font-headline-md text-headline-md text-slate-dark">{name}</div>
        <div className="font-body-sm text-body-sm text-on-surface-variant mb-space-sm">
          {headline}
        </div>
        <Caption className="block">Summary</Caption>
        <p className="font-body-sm text-body-sm text-slate-dark leading-snug mb-space-sm line-clamp-4">
          {summary}
        </p>
        {blocks.slice(0, 3).map((block) => (
          <div key={block.blockId} className="mb-space-sm">
            <div className="font-body-sm text-body-sm font-semibold text-slate-dark truncate">
              {block.title}
            </div>
            <ul className="list-disc pl-4 space-y-0.5 mt-0.5">
              {block.bullets.slice(0, 2).map((bullet, index) => (
                <li
                  key={index}
                  className="font-body-sm text-[10px] leading-tight text-on-surface-variant line-clamp-2"
                >
                  {bullet}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
