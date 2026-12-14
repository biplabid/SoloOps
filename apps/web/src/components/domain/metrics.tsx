import type { ReactNode } from 'react';
import { JOB_FUNNEL_ORDER, type JobFunnel, type JobStage } from '@soloops/shared';
import { label, money, percent } from '../../lib/format.ts';
import {
  Badge,
  Caption,
  Card,
  Icon,
  ProgressMeter,
  Sparkline,
  cx,
  type Semantic,
} from '../ui/index.tsx';

/**
 * Dual-currency metric card (DESIGN.md section 5.1): a large primary figure
 * with a converted secondary line in monospace underneath.
 */
export function MetricCard({
  caption,
  value,
  secondary,
  badge,
  icon,
  iconTone = 'primary',
  sparkline,
  footer,
}: {
  caption: string;
  value: ReactNode;
  secondary?: ReactNode;
  badge?: ReactNode;
  icon?: string;
  iconTone?: Semantic;
  sparkline?: number[];
  footer?: ReactNode;
}) {
  const iconColor: Record<Semantic, string> = {
    neutral: 'text-on-surface-variant',
    primary: 'text-primary',
    success: 'text-success',
    warning: 'text-warning',
    danger: 'text-danger',
    info: 'text-info',
  };

  return (
    <Card className="flex flex-col justify-between gap-space-xs">
      <div className="flex items-start justify-between gap-space-xs">
        <Caption>{caption}</Caption>
        {badge ?? (icon ? <Icon name={icon} size={16} className={iconColor[iconTone]} /> : null)}
      </div>

      <div>
        <div className="font-metric-display-mobile text-metric-display-mobile md:font-metric-display md:text-metric-display text-on-surface tracking-tight tnum">
          {value}
        </div>
        {secondary ? (
          <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant truncate tnum">
            {secondary}
          </div>
        ) : null}
      </div>

      {sparkline ? <Sparkline values={sparkline} /> : null}
      {footer ? <div className="flex items-center gap-1">{footer}</div> : null}
    </Card>
  );
}

/** Colour per funnel stage, consistent across the funnel bar and the badges. */
const STAGE_TONE: Record<string, Semantic> = {
  sourced: 'neutral',
  applied: 'info',
  screening: 'primary',
  interviewing: 'warning',
  offer: 'success',
  contracted: 'success',
};

const STAGE_FILL: Record<Semantic, string> = {
  neutral: 'bg-surface-container-high',
  primary: 'bg-primary-container',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

/**
 * Stacked funnel bar with a badge row beneath it. Stages with no
 * opportunities are dropped from the bar but kept in the badge row, so the
 * shape of the pipeline stays readable.
 */
export function FunnelBar({
  funnel,
  onStageClick,
}: {
  funnel: JobFunnel;
  onStageClick?: (stage: JobStage) => void;
}) {
  const ordered = JOB_FUNNEL_ORDER.map(
    (stage) => funnel.stages.find((s) => s.stage === stage) ?? {
      stage,
      count: 0,
      valueUsdMinor: 0,
      weightedValueUsdMinor: 0,
    },
  );
  const total = ordered.reduce((n, s) => n + s.count, 0);

  return (
    <div className="space-y-space-sm">
      <div className="flex h-3 w-full rounded-full overflow-hidden bg-surface-container gap-0.5">
        {total === 0 ? (
          <div className="w-full bg-surface-container-high" />
        ) : (
          ordered
            .filter((s) => s.count > 0)
            .map((s) => (
              <div
                key={s.stage}
                className={cx('h-full transition-all', STAGE_FILL[STAGE_TONE[s.stage] ?? 'neutral'])}
                style={{ width: `${(s.count / total) * 100}%` }}
                title={`${label(s.stage)}: ${s.count}`}
              />
            ))
        )}
      </div>

      <div className="flex flex-wrap gap-1">
        {ordered.map((s) => (
          <button
            key={s.stage}
            type="button"
            disabled={!onStageClick}
            onClick={() => onStageClick?.(s.stage)}
            className={cx(
              'rounded-lg transition-transform',
              onStageClick ? 'active:scale-95 cursor-pointer' : 'cursor-default',
            )}
          >
            <Badge tone={STAGE_TONE[s.stage] ?? 'neutral'} dot>
              {label(s.stage)} {s.count}
            </Badge>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The funnel footer strip: conversion rates and weighted pipeline value. */
export function FunnelFooter({
  funnel,
  displayCurrency,
  convert,
}: {
  funnel: JobFunnel;
  displayCurrency: string;
  convert: (usdMinor: number) => number;
}) {
  const cells: Array<{ caption: string; value: string }> = [
    { caption: 'Interview rate', value: percent(funnel.interviewRatePct) },
    { caption: 'Offer rate', value: percent(funnel.offerRatePct) },
    {
      caption: 'Weighted pipeline',
      value: money(convert(funnel.weightedPipelineUsdMinor), displayCurrency, { compact: true }),
    },
  ];

  return (
    <div className="flex items-stretch divide-x divide-outline-variant/40 border-t border-outline-variant/40 pt-space-sm -mx-space-md px-space-md">
      {cells.map((cell) => (
        <div key={cell.caption} className="flex-1 px-space-sm first:pl-0 last:pr-0">
          <Caption className="block truncate">{cell.caption}</Caption>
          <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface tnum mt-0.5">
            {cell.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Compliance threshold meter with a headroom badge (DESIGN.md section 5.2). */
export function ComplianceMeter({
  caption,
  used,
  limit,
  formatValue,
  tone,
  note,
  markerAt,
  markerLabel,
}: {
  caption: string;
  used: number;
  limit: number;
  formatValue: (minor: number) => string;
  tone?: Semantic;
  note?: ReactNode;
  markerAt?: number;
  markerLabel?: string;
}) {
  const pct = limit <= 0 ? 0 : (used / limit) * 100;
  // Thresholds mirror DESIGN.md: emerald safe, amber approaching, rose over.
  const resolvedTone: Semantic = tone ?? (pct >= 100 ? 'danger' : pct >= 85 ? 'warning' : 'success');
  const headroom = Math.max(0, limit - used);

  return (
    <div className="space-y-space-xs">
      <div className="flex items-end justify-between gap-space-sm">
        <div className="min-w-0">
          <Caption>{caption}</Caption>
          <div className="font-metric-display-mobile text-metric-display-mobile text-on-surface tnum">
            {formatValue(used)}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
            of {formatValue(limit)}
          </div>
          <Badge tone={resolvedTone} className="mt-0.5">
            {pct >= 100 ? 'Over limit' : `${formatValue(headroom)} left`}
          </Badge>
        </div>
      </div>

      <ProgressMeter
        value={used}
        max={limit}
        tone={resolvedTone}
        height={8}
        markerAt={markerAt}
        markerLabel={markerLabel}
      />

      {note ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant">{note}</p>
      ) : null}
    </div>
  );
}
