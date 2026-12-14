import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  API_ROUTES,
  type Invoice,
  type JobList,
  type Me,
  type TaxSnapshot,
} from '@soloops/shared';
import { api } from '../../lib/api.ts';
import { daysUntil, inrShort, money, shortDate } from '../../lib/format.ts';
import { Icon, cx } from '../ui/index.tsx';

/** Open/close state for a header dropdown, closing on outside click or Escape. */
function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        'absolute right-0 mt-2 overflow-hidden rounded-xl border border-outline bg-surface shadow-card z-[70]',
        className,
      )}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

type Tone = 'danger' | 'warning' | 'info';
type Notice = {
  /** Includes the state it describes, so a changed situation re-notifies. */
  id: string;
  tone: Tone;
  icon: string;
  title: string;
  detail: string;
  when: string;
  to: string;
  sortKey: number;
};

const READ_KEY = 'soloops.notifications.read';
const OPEN_INVOICE = new Set(['sent', 'viewed', 'partially_paid', 'overdue']);
const DAY = 864e5;

function loadRead(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(READ_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveRead(ids: Set<string>) {
  try {
    // Bounded: ids of resolved items are never seen again.
    localStorage.setItem(READ_KEY, JSON.stringify([...ids].slice(-300)));
  } catch {
    // Private mode: read state just won't persist.
  }
}

/**
 * Builds notifications from data the app already loads: job follow-ups,
 * unpaid invoices near or past due, and advance-tax instalments. Shares query
 * keys with the screens, so the bell costs at most one extra fetch each.
 */
function useNotices(): { notices: Notice[]; loading: boolean } {
  const jobs = useQuery({
    queryKey: ['jobs', 'notifications'],
    queryFn: () => api.get<JobList>(API_ROUTES.jobs, { limit: 200, sort: 'updated_desc' }),
    refetchInterval: 5 * 60_000,
  });
  const invoices = useQuery({
    queryKey: ['invoices', 'notifications'],
    queryFn: () => api.get<{ items: Invoice[] }>(API_ROUTES.invoices, { limit: 200 }),
    refetchInterval: 5 * 60_000,
  });
  const tax = useQuery({
    queryKey: ['tax', 'snapshot'],
    queryFn: () => api.get<TaxSnapshot>(API_ROUTES.tax),
  });

  const notices = useMemo(() => {
    const now = Date.now();
    const out: Notice[] = [];

    for (const job of jobs.data?.items ?? []) {
      if (!job.nextActionAt) continue;
      const at = Date.parse(job.nextActionAt);
      if (at > now + DAY) continue;
      const overdue = at < now;
      out.push({
        id: `job:${job.id}:${job.nextActionAt}`,
        tone: overdue ? 'danger' : 'warning',
        icon: 'event_upcoming',
        title: `${overdue ? 'Overdue follow-up' : 'Follow up'}: ${job.company}`,
        detail: job.nextActionNote || job.role,
        when: overdue ? `due ${daysUntil(job.nextActionAt)}` : `due ${shortDate(job.nextActionAt)}`,
        to: '/pipeline',
        sortKey: at,
      });
    }

    for (const inv of invoices.data?.items ?? []) {
      if (!OPEN_INVOICE.has(inv.status)) continue;
      const due = Date.parse(`${inv.dueOn}T23:59:59`);
      const overdue = inv.status === 'overdue' || due < now;
      if (!overdue && due > now + 3 * DAY) continue;
      out.push({
        id: `inv:${inv.id}:${inv.dueOn}:${overdue ? 'overdue' : 'soon'}`,
        tone: overdue ? 'danger' : 'warning',
        icon: 'receipt_long',
        title: `Invoice ${inv.number} ${overdue ? 'is overdue' : 'is due soon'}`,
        detail: `${money(inv.totalMinor, inv.currency)}${inv.client?.name ? ` · ${inv.client.name}` : ''}`,
        when: overdue ? `due ${daysUntil(inv.dueOn)}` : `due ${shortDate(inv.dueOn)}`,
        to: '/finance',
        sortKey: due,
      });
    }

    for (const inst of tax.data?.advanceTax.instalments ?? []) {
      if (inst.status !== 'due_soon' && inst.status !== 'overdue') continue;
      if (inst.shortfallInrMinor <= 0) continue;
      const overdue = inst.status === 'overdue';
      out.push({
        id: `tax:${inst.quarter}:${inst.dueOn}:${inst.status}`,
        tone: overdue ? 'danger' : 'warning',
        icon: 'account_balance',
        title: `Advance tax ${inst.quarter} ${overdue ? 'is overdue' : 'is due soon'}`,
        detail: `${inrShort(inst.shortfallInrMinor)} still to pay`,
        when: overdue ? `due ${daysUntil(inst.dueOn)}` : `due ${shortDate(inst.dueOn)}`,
        to: '/tax',
        sortKey: Date.parse(`${inst.dueOn}T00:00:00`),
      });
    }

    // Overdue first, then soonest.
    const rank: Record<Tone, number> = { danger: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone] || a.sortKey - b.sortKey);
  }, [jobs.data, invoices.data, tax.data]);

  return { notices, loading: jobs.isPending || invoices.isPending || tax.isPending };
}

const TONE_ICON: Record<Tone, string> = {
  danger: 'text-danger bg-danger-subtle',
  warning: 'text-warning-fg bg-warning-subtle',
  info: 'text-primary bg-primary-container/10',
};

export function NotificationsMenu() {
  const { open, setOpen, ref } = useDropdown();
  const navigate = useNavigate();
  const { notices, loading } = useNotices();
  const [read, setRead] = useState<Set<string>>(loadRead);

  const unread = notices.filter((n) => !read.has(n.id)).length;

  const markRead = (ids: string[]) => {
    setRead((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      saveRead(next);
      return next;
    });
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low transition-colors relative"
      >
        <Icon name="notifications" size={20} />
        {unread > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-error text-[10px] font-semibold leading-4 text-white text-center tnum">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <Panel className="w-[340px] max-w-[calc(100vw-24px)]">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-outline-variant/40">
            <span className="text-sm font-semibold text-on-surface">Notifications</span>
            {unread > 0 ? (
              <button
                type="button"
                onClick={() => markRead(notices.map((n) => n.id))}
                className="text-[11px] font-medium text-primary hover:underline"
              >
                Mark all read
              </button>
            ) : null}
          </div>

          <div className="max-h-[60vh] overflow-y-auto">
            {loading && notices.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-on-surface-variant">Loading…</p>
            ) : notices.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <Icon name="notifications_off" size={24} className="text-outline" />
                <p className="mt-1 text-sm text-on-surface">You're all caught up</p>
                <p className="text-[11px] text-on-surface-variant">
                  Follow-ups, invoices and advance tax due soon will show here.
                </p>
              </div>
            ) : (
              notices.map((n) => {
                const isRead = read.has(n.id);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      markRead([n.id]);
                      setOpen(false);
                      navigate(n.to);
                    }}
                    className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-surface-container-low border-b border-outline-variant/30 last:border-b-0"
                  >
                    <span
                      className={cx(
                        'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                        TONE_ICON[n.tone],
                      )}
                    >
                      <Icon name={n.icon} size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cx(
                          'block truncate text-sm',
                          isRead ? 'text-on-surface-variant' : 'font-semibold text-on-surface',
                        )}
                      >
                        {n.title}
                      </span>
                      <span className="block truncate text-[11px] text-on-surface-variant">{n.detail}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-[10px] text-outline whitespace-nowrap">{n.when}</span>
                      {!isRead ? <span className="h-1.5 w-1.5 rounded-full bg-primary" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// User menu
// ---------------------------------------------------------------------------

/**
 * Clears IAP's sign-in cookie. IAP intercepts this query parameter on any
 * path; the next request goes back through Google sign-in.
 */
const IAP_SIGN_OUT = '/?gcp-iap-mode=CLEAR_LOGIN_COOKIE';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?';
}

function Row({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-on-surface-variant">{label}</span>
      <span className="text-on-surface truncate">{value}</span>
    </div>
  );
}

export function UserMenu() {
  const { open, setOpen, ref } = useDropdown();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<Me>(API_ROUTES.me),
    staleTime: 10 * 60_000,
  });
  const user = me.data;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Account"
        className="w-8 h-8 rounded-full bg-primary flex items-center justify-center shrink-0 text-on-primary text-xs font-semibold hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary/30"
      >
        {user ? initials(user.name) : <Icon name="person" size={18} className="text-on-primary" />}
      </button>

      {open ? (
        <Panel className="w-[300px] max-w-[calc(100vw-24px)]">
          <div className="flex items-center gap-3 px-4 py-4 border-b border-outline-variant/40">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-on-primary">
              {user ? initials(user.name) : '?'}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-on-surface">
                {user?.name ?? (me.isError ? 'Unknown user' : 'Loading…')}
              </span>
              <span className="block truncate text-xs text-on-surface-variant">{user?.email ?? ''}</span>
            </span>
          </div>

          {user ? (
            <div className="space-y-1.5 px-4 py-3 border-b border-outline-variant/40">
              <div className="flex items-center gap-1.5 text-xs text-on-surface-variant">
                <Icon name={user.signedInVia === 'google_iap' ? 'verified_user' : 'info'} size={14} />
                {user.signedInVia === 'google_iap'
                  ? 'Signed in with Google'
                  : 'No sign-in on this environment'}
              </div>
              <Row label="Time zone" value={user.timezone} />
              <Row
                label="Currencies"
                value={
                  user.billingCurrency && user.homeCurrency
                    ? `Bill in ${user.billingCurrency} · home ${user.homeCurrency}`
                    : null
                }
              />
            </div>
          ) : null}

          <div className="p-2">
            <button
              type="button"
              disabled={user?.signedInVia !== 'google_iap'}
              onClick={() => window.location.assign(IAP_SIGN_OUT)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-danger hover:bg-danger-subtle disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
            >
              <Icon name="logout" size={18} />
              Sign out
            </button>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
