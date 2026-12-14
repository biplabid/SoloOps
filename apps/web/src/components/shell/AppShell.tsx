import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV_ITEMS } from '@soloops/tokens';
import { Icon, cx } from '../ui/index.tsx';
import { LogTimeSheet, NewInvoiceSheet, NewJobSheet } from '../domain/create.tsx';
import { CurrencyToggle } from './CurrencyToggle.tsx';
import { NotificationsMenu, UserMenu } from './HeaderMenus.tsx';

/**
 * Global quick-add, per the spec's sticky header: + New Job, + Log Time,
 * + Create Invoice. Collapses to a single icon button below `sm`, where three
 * labelled buttons would crowd out the title.
 */
function QuickAdd() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheet, setSheet] = useState<'job' | 'time' | 'invoice' | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  // Close on an outside click or Escape, so the menu cannot be left stranded.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const actions = [
    { id: 'job', label: 'New Job', icon: 'work' },
    { id: 'time', label: 'Log Time', icon: 'timer' },
    { id: 'invoice', label: 'Create Invoice', icon: 'receipt_long' },
  ] as const;

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className="flex items-center gap-1.5 rounded-lg bg-primary-container px-2.5 h-8 text-on-primary shadow-primary transition-opacity hover:opacity-95"
      >
        <Icon name="add" size={18} />
        <span className="hidden sm:inline text-label-ui font-label-ui">New</span>
      </button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 mt-1 w-52 overflow-hidden rounded-xl border border-outline bg-surface shadow-card z-[70]"
        >
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setSheet(a.id);
                setMenuOpen(false);
              }}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-on-surface hover:bg-surface-container-low"
            >
              <Icon name={a.icon} size={18} className="text-on-surface-variant" />
              {a.label}
            </button>
          ))}
        </div>
      ) : null}

      <NewJobSheet open={sheet === 'job'} onClose={() => setSheet(null)} />
      <LogTimeSheet open={sheet === 'time'} onClose={() => setSheet(null)} />
      <NewInvoiceSheet open={sheet === 'invoice'} onClose={() => setSheet(null)} />
    </div>
  );
}

/**
 * Global shell from DESIGN.md section 4: sticky header, a dark slate 240px
 * sidebar from the `md` breakpoint up, and the five-workflow bottom tab bar on
 * mobile. Both navigations render the same NAV_ITEMS so they cannot drift.
 */
/**
 * Remembers the rail's collapsed state across reloads. A nav that silently
 * re-expands on every visit is worse than one that never collapses.
 */
const COLLAPSE_KEY = 'soloops.nav.collapsed';

function useCollapsed(): [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      // Private mode or blocked site data: default to expanded.
      return false;
    }
  });
  return [
    collapsed,
    (next: boolean) => {
      setCollapsed(next);
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        /* nothing to do; the choice just will not persist */
      }
    },
  ];
}

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useCollapsed();
  const active = [...NAV_ITEMS]
    .sort((a, b) => b.path.length - a.path.length)
    .find((item) => (item.path === '/' ? pathname === '/' : pathname.startsWith(item.path)));

  return (
    <div className="min-h-dvh bg-surface">
      <SideNav collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />

      {/* overflow-x-clip (not hidden): wide content such as the kanban board
          scrolls inside its own container instead of widening the page, and
          unlike overflow-hidden it does not break the sticky header. */}
      <div
        className={cx(
          'flex flex-col min-h-dvh min-w-0 overflow-x-clip',
          collapsed ? 'md:pl-16' : 'md:pl-60',
        )}
      >
        <header className="sticky top-0 z-50 pt-safe bg-surface/80 backdrop-blur-xl shadow-card">
          <div className="h-16 px-margin flex items-center justify-between gap-space-sm">
            <div className="flex items-center gap-space-sm min-w-0">
              <div className="md:hidden flex items-center justify-center w-8 h-8 rounded-lg bg-primary-container text-on-primary shrink-0">
                <Icon name="bolt" size={18} />
              </div>
              <div className="flex flex-col truncate">
                <span className="font-headline-md text-headline-md tracking-tight text-on-surface truncate">
                  SoloOps
                </span>
                <span className="font-label-ui text-label-ui text-on-surface-variant uppercase tracking-wider truncate">
                  {pathname.startsWith('/guide') ? 'Field Manual' : (active?.subtitle ?? 'Command Overview')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-space-xs">
              <QuickAdd />
              <CurrencyToggle />
              <NavLink
                to="/guide"
                aria-label="Field Manual"
                title="Field Manual"
                className={({ isActive }) =>
                  cx(
                    'w-8 h-8 rounded-lg flex items-center justify-center transition-colors',
                    isActive
                      ? 'bg-primary-container/10 text-primary'
                      : 'text-on-surface-variant hover:bg-surface-container-low',
                  )
                }
              >
                <Icon name="help" size={20} />
              </NavLink>
              <NotificationsMenu />
              <UserMenu />
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-shell mx-auto px-margin md:px-margin-desktop pb-24 md:pb-space-xl pt-space-md">
          {children}
        </main>
      </div>

      <BottomNav />
    </div>
  );
}

function SideNav({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <nav
      aria-label="Primary"
      className={cx(
        'hidden md:flex fixed left-0 top-0 bottom-0 flex-col bg-slate-dark z-50 transition-[width] duration-200',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      <div
        className={cx(
          'h-16 flex items-center gap-space-sm shrink-0',
          collapsed ? 'px-space-sm justify-center' : 'px-space-lg',
        )}
      >
        <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-primary-container text-on-primary shrink-0">
          <Icon name="bolt" size={18} />
        </div>
        {!collapsed ? (
          <span className="font-headline-md text-headline-md text-white tracking-tight">
            SoloOps
          </span>
        ) : null}
      </div>

      <div className="flex-1 px-space-sm py-space-sm space-y-0.5 overflow-y-auto no-scrollbar">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === '/'}
            // The label is the accessible name when it is visible; when the
            // rail is collapsed the title attribute carries it instead.
            title={collapsed ? item.subtitle : undefined}
            className={({ isActive }) =>
              cx(
                'flex items-center gap-space-sm py-2 rounded-lg transition-colors',
                collapsed ? 'px-0 justify-center' : 'px-space-sm',
                'font-body-md text-body-md',
                isActive
                  ? 'bg-white/10 text-white font-semibold'
                  : 'text-white/60 hover:text-white hover:bg-white/5',
              )
            }
          >
            <Icon name={item.icon} size={18} />
            {!collapsed ? <span className="truncate">{item.label}</span> : null}
            {collapsed ? <span className="sr-only">{item.label}</span> : null}
          </NavLink>
        ))}
      </div>

      <div className={cx('py-space-md shrink-0', collapsed ? 'px-space-sm' : 'px-space-lg')}>
        <NavLink
          to="/guide"
          title={collapsed ? 'Field Manual' : undefined}
          className={({ isActive }) =>
            cx(
              'mb-1 flex w-full items-center gap-space-sm rounded-lg py-2 transition-colors font-body-sm text-body-sm',
              collapsed ? 'justify-center' : 'px-space-sm',
              isActive ? 'bg-white/10 text-white font-semibold' : 'text-white/60 hover:bg-white/5 hover:text-white',
            )
          }
        >
          <Icon name="menu_book" size={18} />
          {!collapsed ? <span>Field Manual</span> : <span className="sr-only">Field Manual</span>}
        </NavLink>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          className={cx(
            'flex w-full items-center gap-space-sm rounded-lg py-2 text-white/60 transition-colors hover:bg-white/5 hover:text-white',
            collapsed ? 'justify-center' : 'px-space-sm',
          )}
        >
          <Icon name={collapsed ? 'chevron_right' : 'chevron_left'} size={18} />
          {!collapsed ? <span className="font-body-sm text-body-sm">Collapse</span> : null}
        </button>
        {!collapsed ? (
          <p className="mt-space-sm font-label-mono-xs text-label-mono-xs text-white/40">
            Independent operator desk
          </p>
        ) : null}
      </div>
    </nav>
  );
}

function BottomNav() {
  return (
    <nav
      aria-label="Primary"
      className="md:hidden fixed bottom-0 w-full z-50 pb-safe bg-surface/90 backdrop-blur-xl shadow-nav-up"
    >
      <div className="flex items-stretch justify-around h-16">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === '/'}
            className={({ isActive }) =>
              cx(
                'flex flex-col items-center justify-center gap-0.5 flex-1 transition-colors',
                isActive
                  ? 'text-primary-container font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface',
              )
            }
          >
            <Icon name={item.icon} size={20} />
            <span className="font-label-ui text-label-ui">{item.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
