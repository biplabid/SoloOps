import type { Currency } from '@soloops/shared';

/**
 * All money crosses the wire as integer minor units. These helpers are the
 * only place that divides by 100, so a rounding choice is made once.
 */

const SYMBOLS: Record<string, string> = {
  USD: '$',
  INR: '₹',
  EUR: '€',
  GBP: '£',
  AED: 'AED ',
  SGD: 'S$',
};

/** Indian digit grouping (1,23,45,678) for INR; Western grouping otherwise. */
export function money(
  minor: number | null | undefined,
  currency: Currency | string = 'USD',
  opts: { decimals?: boolean; compact?: boolean } = {},
): string {
  if (minor === null || minor === undefined) return '—';
  const major = minor / 100;
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const decimals = opts.decimals ?? false;

  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
    notation: opts.compact ? 'compact' : 'standard',
  }).format(major);

  return `${SYMBOLS[currency] ?? `${currency} `}${formatted}`;
}

/**
 * Indian crore/lakh shorthand, which is how statutory thresholds are read
 * (the 44ADA ceiling is "75L", never "7,500,000").
 */
export function inrShort(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const rupees = minor / 100;
  if (Math.abs(rupees) >= 1e7) return `₹${(rupees / 1e7).toFixed(2).replace(/\.00$/, '')}Cr`;
  if (Math.abs(rupees) >= 1e5) return `₹${(rupees / 1e5).toFixed(2).replace(/\.00$/, '')}L`;
  return money(minor, 'INR');
}

export function percent(value: number | null | undefined, decimals = 1): string {
  if (value === null || value === undefined) return '—';
  return `${value.toFixed(decimals).replace(/\.0$/, '')}%`;
}

/** Elapsed seconds as HH:MM:SS, for the billable timer. */
export function duration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

/** Minutes as "2h 30m" for block durations and day totals. */
export function minutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function timeOfDay(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(
    new Date(iso.length === 10 ? `${iso}T00:00:00` : iso),
  );
}

/** Signed day count relative to today, as "18d" / "3d ago" / "today". */
export function daysUntil(iso: string | null | undefined): string {
  if (!iso) return '—';
  const target = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  const days = Math.ceil((target.getTime() - Date.now()) / 864e5);
  if (days === 0) return 'today';
  return days > 0 ? `${days}d` : `${Math.abs(days)}d ago`;
}

/** Converts minor units between currencies at a given rate. */
export function convert(minor: number, rate: number): number {
  return Math.round(minor * rate);
}

/** Title-cases a snake_case enum value for display. */
export function label(value: string): string {
  return value
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
