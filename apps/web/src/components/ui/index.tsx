/**
 * Primitives lifted from the Stitch screens.
 *
 * Each one corresponds to a repeated pattern in the exported HTML, so the
 * class strings here are the Stitch classes - the token names in the Tailwind
 * preset are the Material-3 names Stitch emits. Keep them in step: a visual
 * tweak belongs in the token preset, not inlined per screen.
 */
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Material Symbols glyph. Sized in px to match the Stitch export exactly. */
export function Icon({
  name,
  size = 16,
  className,
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx('material-symbols-outlined leading-none', className)}
      style={{ fontSize: `${size}px` }}
      aria-hidden="true"
    >
      {name}
    </span>
  );
}

/** The standard white container card used across every screen. */
export function Card({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article';
}) {
  return (
    <Tag
      className={cx(
        'bg-surface-container-lowest rounded-xl shadow-sm p-space-md',
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function SectionHeader({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-space-sm mb-space-sm">
      <div className="flex items-center gap-space-xs min-w-0">
        <h2 className="font-headline-md text-headline-md text-on-surface truncate">{title}</h2>
        {meta ? (
          <span className="font-label-mono-xs text-label-mono-xs text-on-surface-variant shrink-0">
            {meta}
          </span>
        ) : null}
      </div>
      {action}
    </div>
  );
}

/** Small uppercase caption used for every metric label. */
export function Caption({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        'font-label-ui text-label-ui uppercase tracking-wider text-on-surface-variant',
        className,
      )}
    >
      {children}
    </span>
  );
}

export type Semantic = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_STYLES: Record<Semantic, string> = {
  neutral: 'bg-surface-container-high text-on-surface-variant',
  primary: 'bg-primary-fixed text-primary',
  success: 'bg-success-subtle text-success-fg',
  warning: 'bg-warning-subtle text-warning-fg',
  danger: 'bg-danger-subtle text-danger-fg',
  info: 'bg-info-subtle text-info-fg',
};

/** Status pill. Monospace because most of them carry a figure. */
export function Badge({
  children,
  tone = 'neutral',
  dot = false,
  icon,
  className,
}: {
  children: ReactNode;
  tone?: Semantic;
  dot?: boolean;
  icon?: string;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg font-label-mono-xs',
        'text-label-mono-xs font-semibold whitespace-nowrap',
        BADGE_STYLES[tone],
        className,
      )}
    >
      {dot ? <span className="w-1.5 h-1.5 rounded-full bg-current" /> : null}
      {icon ? <Icon name={icon} size={12} /> : null}
      {children}
    </span>
  );
}

const BUTTON_STYLES = {
  primary:
    'bg-primary-container text-on-primary shadow-primary hover:opacity-95 active:scale-[0.98]',
  secondary:
    'bg-surface-container text-on-surface shadow-sm hover:bg-surface-container-high active:scale-[0.98]',
  ghost: 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface',
  danger: 'bg-danger text-white hover:opacity-95 active:scale-[0.98]',
} as const;

export function Button({
  children,
  variant = 'secondary',
  icon,
  type = 'button',
  disabled,
  loading,
  onClick,
  className,
}: {
  children?: ReactNode;
  variant?: keyof typeof BUTTON_STYLES;
  icon?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  loading?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      onClick={onClick}
      className={cx(
        'inline-flex items-center justify-center gap-1 h-8 px-space-sm rounded-lg',
        'font-label-ui text-label-ui uppercase tracking-wide transition-all',
        'disabled:opacity-50 disabled:pointer-events-none',
        BUTTON_STYLES[variant],
        className,
      )}
    >
      {loading ? <Icon name="progress_activity" size={14} className="animate-spin" /> : null}
      {!loading && icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}

/** Icon-only square button, as used in the filter/refresh row. */
export function IconButton({
  icon,
  label: ariaLabel,
  onClick,
  active,
  className,
}: {
  icon: string;
  label: string;
  onClick?: () => void;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className={cx(
        'flex items-center justify-center w-8 h-8 rounded-lg shadow-sm transition-transform',
        'active:scale-95',
        active ? 'bg-primary-fixed text-primary' : 'bg-surface-container text-on-surface',
        className,
      )}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

/** The pill-group tab control that appears on every screen. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cx('inline-flex p-0.5 bg-surface-container rounded-lg shrink-0', className)}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            type="button"
            aria-selected={selected}
            onClick={() => onChange(option.value)}
            className={cx(
              'rounded-lg font-label-ui text-label-ui transition-all whitespace-nowrap',
              size === 'sm' ? 'px-space-sm py-0.5' : 'px-space-sm py-1',
              selected
                ? 'bg-surface-container-lowest text-primary shadow-sm font-semibold'
                : 'text-on-surface-variant hover:text-on-surface',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Threshold progress bar (DESIGN.md section 5.2). Used for the 44ADA ceiling,
 * the GST export threshold and the tax set-aside meter.
 */
export function ProgressMeter({
  value,
  max,
  tone = 'primary',
  height = 8,
  /** Optional dashed marker, e.g. the lower ceiling inside the higher one. */
  markerAt,
  markerLabel,
}: {
  value: number;
  max: number;
  tone?: Semantic;
  height?: number;
  markerAt?: number;
  markerLabel?: string;
}) {
  const pct = max <= 0 ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  const fill: Record<Semantic, string> = {
    neutral: 'bg-on-surface-variant',
    primary: 'bg-primary-container',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    info: 'bg-info',
  };
  const markerPct =
    markerAt !== undefined && max > 0 ? Math.min(100, (markerAt / max) * 100) : null;

  return (
    <div
      className="relative w-full bg-surface-container rounded-full overflow-hidden"
      style={{ height: `${height}px` }}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cx('h-full rounded-full transition-[width] duration-500', fill[tone])}
        style={{ width: `${pct}%` }}
      />
      {markerPct !== null ? (
        <div
          className="absolute top-0 h-full border-l-2 border-dashed border-on-surface-variant/60"
          style={{ left: `${markerPct}%` }}
          title={markerLabel}
        />
      ) : null}
    </div>
  );
}

/** Bar sparkline from the KPI cards. The last bar is highlighted. */
export function Sparkline({
  values,
  height = 20,
  tone = 'primary',
}: {
  values: number[];
  height?: number;
  tone?: Semantic;
}) {
  const max = Math.max(1, ...values);
  const highlight: Record<Semantic, string> = {
    neutral: 'bg-on-surface-variant',
    primary: 'bg-primary-container',
    success: 'bg-success',
    warning: 'bg-warning',
    danger: 'bg-danger',
    info: 'bg-info',
  };
  return (
    <div className="flex items-end gap-1 pt-1" style={{ height: `${height}px` }}>
      {values.map((v, index) => (
        <div
          key={index}
          className={cx(
            'w-full rounded-t-sm',
            index === values.length - 1 ? highlight[tone] : 'bg-surface-container-high',
          )}
          style={{ height: `${Math.max(8, (v / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}

/** Loading placeholder sized to the thing it replaces. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cx('animate-pulse bg-surface-container rounded-lg', className)}
      aria-hidden="true"
    />
  );
}

export function EmptyState({
  icon = 'inbox',
  title,
  detail,
  action,
}: {
  icon?: string;
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-space-xs py-space-xl text-center">
      <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-surface-container text-on-surface-variant">
        <Icon name={icon} size={20} />
      </div>
      <p className="font-body-md text-body-md font-medium text-on-surface">{title}</p>
      {detail ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant max-w-xs">{detail}</p>
      ) : null}
      {action}
    </div>
  );
}

/** Inline error with a retry affordance, used by every data-backed screen. */
export function ErrorState({
  message,
  requestId,
  onRetry,
}: {
  message: string;
  requestId?: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="flex flex-col gap-space-sm items-start border border-danger/20">
      <div className="flex items-start gap-space-sm">
        <Icon name="error" size={18} className="text-danger shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="font-body-md text-body-md text-on-surface">{message}</p>
          {requestId ? (
            <p className="font-label-mono-xs text-label-mono-xs text-on-surface-variant mt-0.5">
              Request {requestId}
            </p>
          ) : null}
        </div>
      </div>
      {onRetry ? (
        <Button variant="secondary" icon="refresh" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </Card>
  );
}

/** Bottom sheet on mobile, right drawer at desktop width. */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  /**
   * Close on Escape, and stop the page behind from scrolling while open.
   *
   * The drawer had neither. Without the key handler there was no way to
   * dismiss it from the keyboard -- the only close affordances were a
   * backdrop click and an X -- and that backdrop covers the whole viewport,
   * so a sheet left open silently swallowed every click on the app behind it.
   */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  // Portalled to <body>: callers render sheets from inside the sticky header,
  // whose backdrop-filter makes it the containing block for `position: fixed`
  // descendants. Rendered in place, the drawer was clipped to the header's
  // height and its form fields were unreachable.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end md:items-stretch md:justify-end">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-inverse-surface/40 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'relative w-full md:w-[440px] max-h-[88dvh] md:max-h-none bg-surface',
          'rounded-t-xl md:rounded-none flex flex-col shadow-card',
        )}
      >
        <div className="flex items-center justify-between gap-space-sm px-margin py-space-md border-b border-outline-variant/40">
          <h2 className="font-headline-md text-headline-md text-on-surface truncate">{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <div className="flex-1 overflow-y-auto px-margin py-space-md space-y-space-md">
          {children}
        </div>
        {footer ? (
          <div className="px-margin py-space-md border-t border-outline-variant/40 pb-safe">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/** Transient confirmation toast, as used after an AI keyword injection. */
export function Toast({ message, tone = 'success' }: { message: string; tone?: Semantic }) {
  const bg: Record<Semantic, string> = {
    neutral: 'bg-inverse-surface text-inverse-on-surface',
    primary: 'bg-primary-container text-on-primary',
    success: 'bg-success text-white',
    warning: 'bg-warning text-slate-dark',
    danger: 'bg-danger text-white',
    info: 'bg-info text-white',
  };
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        'fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[70]',
        'px-space-md py-space-sm rounded-xl shadow-card',
        'font-body-md text-body-md font-medium whitespace-nowrap',
        bg[tone],
      )}
    >
      {message}
    </div>
  );
}

/** Label + value row used throughout the detail sheets. */
export function DetailRow({
  label: rowLabel,
  value,
  mono = true,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-space-sm py-1">
      <span className="font-body-sm text-body-sm text-on-surface-variant shrink-0">
        {rowLabel}
      </span>
      <span
        className={cx(
          'text-right text-on-surface',
          mono
            ? 'font-label-mono-md text-label-mono-md tnum'
            : 'font-body-sm text-body-sm',
        )}
      >
        {value}
      </span>
    </div>
  );
}
