import type { Currency } from '@soloops/shared';

const SYMBOL: Record<Currency, string> = { USD: '$', INR: '₹', EUR: '€', GBP: '£', AED: 'AED ', SGD: 'S$' };

/** Integer minor units -> "$4,800" / "₹4,04,400" (Indian grouping for INR). */
export function money(minor: number | null | undefined, currency: Currency, opts: { decimals?: boolean } = {}): string {
  if (minor === null || minor === undefined) return '—';
  const major = minor / 100;
  const decimals = opts.decimals ?? false;
  const n = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(Math.abs(major));
  return `${major < 0 ? '−' : ''}${SYMBOL[currency]}${n}`;
}

/** Compact: ₹26.9L, ₹1.2Cr, $38.4k. */
export function moneyCompact(minor: number | null | undefined, currency: Currency): string {
  if (minor === null || minor === undefined) return '—';
  const major = minor / 100;
  const abs = Math.abs(major);
  const sign = major < 0 ? '−' : '';
  const sym = SYMBOL[currency];
  if (currency === 'INR') {
    if (abs >= 1e7) return `${sign}${sym}${(abs / 1e7).toFixed(2)}Cr`;
    if (abs >= 1e5) return `${sign}${sym}${(abs / 1e5).toFixed(2)}L`;
  }
  if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e4) return `${sign}${sym}${(abs / 1e3).toFixed(1)}k`;
  return money(minor, currency);
}

/** Major-unit text field -> integer minor units. */
export function toMinor(input: string | number): number {
  const n = typeof input === 'number' ? input : Number(String(input).replace(/[,\s₹$]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export const pct = (n: number | null | undefined, digits = 1) =>
  n === null || n === undefined ? '—' : `${n.toFixed(digits)}%`;

/** Local YYYY-MM-DD (not UTC - an evening in IST must not become tomorrow). */
export function isoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y!, m! - 1, d! + days));
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function longDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function timeOf(isoDateTime: string): string {
  return new Date(isoDateTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function minutes(m: number): string {
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, '0')).join(':');
}

export function daysUntil(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const target = new Date(y!, m! - 1, d!).getTime();
  const today = new Date(isoDate()).getTime();
  return Math.round((target - today) / 86_400_000);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

export const label = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Indian financial year label for a date, e.g. 2026-27. */
export function financialYear(d: Date = new Date()): string {
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}
