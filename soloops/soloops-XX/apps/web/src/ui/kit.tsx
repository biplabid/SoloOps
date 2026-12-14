import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { errorText } from '../lib/api';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

/* ----------------------------------------------------------- surfaces -- */

export function Card({ children, className, pad = true }: { children?: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('rounded-lg border border-line bg-white shadow-card', pad && 'p-4', className)}>
      {children}
    </section>
  );
}

export function CardHead({ icon, title, sub, right }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        {icon && <div className="mt-0.5 rounded-md bg-brand-soft p-1.5 text-brand">{icon}</div>}
        <div className="min-w-0">
          <h2 className="font-head text-[17px] font-semibold leading-6 text-ink">{title}</h2>
          {sub && <p className="text-[12px] text-ink-3">{sub}</p>}
        </div>
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('text-[11px] font-semibold uppercase tracking-wider text-ink-3', className)}>{children}</div>;
}

export function Metric({
  label: l,
  value,
  sub,
  badge,
  tone = 'ink',
  icon,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  badge?: ReactNode;
  tone?: 'ink' | 'good' | 'warn' | 'bad' | 'brand';
  icon?: ReactNode;
}) {
  const color = { ink: 'text-ink', good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-rose-700', brand: 'text-brand' }[tone];
  return (
    <Card className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <Eyebrow>{l}</Eyebrow>
        {icon && <span className="text-ink-4">{icon}</span>}
      </div>
      <div className={cx('truncate font-mono text-[22px] font-semibold leading-8 sm:text-[26px]', color)}>{value}</div>
      {(sub || badge) && (
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {sub && <span className="truncate font-mono text-[11px] text-ink-3">{sub}</span>}
          {badge}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------- badges -- */

export type Tone = 'good' | 'warn' | 'bad' | 'brand' | 'muted' | 'info';
const TONES: Record<Tone, string> = {
  good: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20',
  warn: 'bg-amber-500/10 text-amber-700 border-amber-500/20',
  bad: 'bg-rose-500/10 text-rose-700 border-rose-500/20',
  brand: 'bg-indigo-500/10 text-indigo-700 border-indigo-500/20',
  info: 'bg-sky-500/10 text-sky-700 border-sky-500/20',
  muted: 'bg-slate-500/10 text-slate-600 border-slate-500/20',
};

export function Badge({ children, tone = 'muted', dot, className }: { children: ReactNode; tone?: Tone; dot?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border px-1.5 font-mono text-[10px] font-medium uppercase tracking-wide', TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------ buttons -- */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'micro';
  busy?: boolean;
  icon?: ReactNode;
};

export function Button({ variant = 'secondary', busy, icon, className, children, disabled, ...rest }: BtnProps) {
  const v = {
    primary: 'h-8 bg-brand px-3 text-white hover:bg-brand-dark border border-brand',
    secondary: 'h-8 border border-line bg-white px-3 text-ink hover:bg-slate-100',
    ghost: 'h-8 px-2 text-ink-2 hover:bg-slate-100',
    danger: 'h-8 border border-rose-200 bg-white px-3 text-rose-700 hover:bg-rose-50',
    micro: 'h-6 border border-line bg-white px-2 font-mono text-[11px] text-brand hover:bg-brand-soft',
  }[variant];
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        v,
        className,
      )}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------- inputs -- */

const field =
  'w-full rounded border border-slate-300 bg-white px-2.5 text-[13px] text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx(field, 'h-8', p.className)} />;
}
export function Textarea(p: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx(field, 'min-h-[80px] py-2 leading-5', p.className)} />;
}
export function Select({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx(field, 'h-8 pr-7', p.className)}>
      {children}
    </select>
  );
}

export function Field({ label: l, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex flex-col gap-1', className)}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">{l}</span>
      {children}
      {hint && <span className="text-[11px] text-ink-4">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label: l }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={l}
      onClick={() => onChange(!checked)}
      className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-slate-300')}
    >
      <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

/** Segmented control (tabs on a tinted track). */
export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={cx('inline-flex rounded-lg border border-line bg-slate-100 p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] transition-colors',
            value === o.value ? 'bg-white font-medium text-brand shadow-card' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- states -- */

export function Spinner({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center justify-center py-10 text-ink-4', className)}>
      <Loader2 className="h-5 w-5 animate-spin" />
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-[13px] text-rose-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">{errorText(error)}</div>
      {onRetry && (
        <button className="font-medium underline" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center">
      {icon && <div className="text-ink-4">{icon}</div>}
      <div className="font-head text-[15px] font-semibold text-ink">{title}</div>
      {children && <p className="max-w-sm text-[13px] text-ink-3">{children}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/* --------------------------------------------------------------- sheet -- */

/** Right-hand slide-over on desktop, bottom sheet on mobile. */
export function Sheet({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-stretch lg:justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div
        className={cx(
          'relative flex max-h-[92vh] w-full flex-col rounded-t-xl border border-line bg-white shadow-pop lg:max-h-none lg:rounded-none lg:rounded-l-xl',
          wide ? 'lg:w-[640px]' : 'lg:w-[480px]',
        )}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div className="min-w-0 font-head text-[16px] font-semibold text-ink">{title}</div>
          <button onClick={onClose} className="rounded p-1 text-ink-3 hover:bg-slate-100" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Thin horizontal progress bar. */
export function Bar({ value, tone = 'brand' }: { value: number; tone?: 'brand' | 'good' | 'warn' | 'bad' }) {
  const c = { brand: 'bg-brand', good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-rose-500' }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
      <div className={cx('h-full rounded-full transition-all', c)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

/** Page title block. */
export function PageHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-head text-[22px] font-bold leading-8 text-ink sm:text-[26px]">{title}</h1>
        {sub && <p className="text-[13px] text-ink-3">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}
