import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Briefcase,
  CalendarClock,
  CheckSquare,
  FileText,
  KanbanSquare,
  Landmark,
  LayoutGrid,
  Plus,
  Settings,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useDisplay } from './lib/display';
import { useFx } from './lib/queries';
import { cx } from './ui/kit';
import { JobForm } from './forms/JobForm';
import { InvoiceForm } from './forms/InvoiceForm';
import { BlockForm, TaskForm } from './forms/PlannerForms';

const NAV = [
  { to: '/', label: 'Command', icon: LayoutGrid, end: true },
  { to: '/studio', label: 'Studio', icon: Sparkles },
  { to: '/pipeline', label: 'Pipeline', icon: KanbanSquare },
  { to: '/planner', label: 'Planner', icon: CalendarClock },
  { to: '/finance', label: 'Finance', icon: Wallet },
  { to: '/tax', label: 'Tax Vault', icon: Landmark },
];

type QuickKind = 'job' | 'invoice' | 'task' | 'block';
const QuickCtx = createContext<(k: QuickKind) => void>(() => {});
export const useQuickAdd = () => useContext(QuickCtx);

function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      {!compact && <span className="font-head text-[17px] font-bold tracking-tight text-white">SoloOps</span>}
    </div>
  );
}

function CurrencySwitch() {
  const { cur, setCur } = useDisplay();
  return (
    <div className="inline-flex rounded border border-line bg-slate-100 p-0.5 font-mono text-[11px]">
      {(['USD', 'INR'] as const).map((c) => (
        <button
          key={c}
          onClick={() => setCur(c)}
          className={cx('rounded px-2 py-0.5', cur === c ? 'bg-white font-semibold text-brand shadow-card' : 'text-ink-3')}
          aria-pressed={cur === c}
        >
          {c} {c === 'USD' ? '$' : '₹'}
        </button>
      ))}
    </div>
  );
}

function FxPill() {
  const fx = useFx();
  if (!fx.data) return null;
  return (
    <span className="hidden items-center gap-1.5 rounded border border-line bg-white px-2 py-1 font-mono text-[11px] text-ink-2 sm:inline-flex" title={`Source: ${fx.data.source}`}>
      <span className={cx('h-1.5 w-1.5 rounded-full', fx.data.stale ? 'bg-amber-500' : 'bg-emerald-500')} />
      USD/INR {fx.data.rate.toFixed(2)}
    </span>
  );
}

function NewMenu({ onPick }: { onPick: (k: QuickKind) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const items: { k: QuickKind; label: string; icon: ReactNode }[] = [
    { k: 'job', label: 'Opportunity', icon: <Briefcase className="h-4 w-4" /> },
    { k: 'invoice', label: 'Invoice', icon: <FileText className="h-4 w-4" /> },
    { k: 'block', label: 'Time block', icon: <CalendarClock className="h-4 w-4" /> },
    { k: 'task', label: 'Task', icon: <CheckSquare className="h-4 w-4" /> },
  ];
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 items-center gap-1 rounded bg-brand px-3 text-[13px] font-semibold text-white hover:bg-brand-dark"
      >
        <Plus className="h-4 w-4" /> New
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-44 rounded-xl border border-line bg-white p-1 shadow-pop">
          {items.map((i) => (
            <button
              key={i.k}
              onClick={() => {
                setOpen(false);
                onPick(i.k);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] text-ink hover:bg-slate-100"
            >
              <span className="text-ink-3">{i.icon}</span>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell() {
  const [quick, setQuick] = useState<QuickKind | null>(null);
  const loc = useLocation();
  useEffect(() => window.scrollTo(0, 0), [loc.pathname]);
  const title = NAV.find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)))?.label ?? 'Settings';

  return (
    <QuickCtx.Provider value={setQuick}>
      <div className="min-h-screen lg:pl-60">
        {/* Desktop command rail */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-white/10 bg-rail lg:flex">
          <div className="px-5 py-5">
            <Logo />
            <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-slate-500">Freelance command center</div>
          </div>
          <nav className="flex-1 space-y-0.5 px-3">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cx(
                    'flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors',
                    isActive ? 'bg-brand text-white' : 'text-slate-400 hover:bg-rail-2 hover:text-white',
                  )
                }
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="px-3 pb-4">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                cx('flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium', isActive ? 'bg-rail-2 text-white' : 'text-slate-400 hover:bg-rail-2 hover:text-white')
              }
            >
              <Settings className="h-4 w-4" /> Settings
            </NavLink>
          </div>
        </aside>

        {/* Header */}
        <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-4 lg:px-6">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="rounded-md bg-rail p-1">
                <Logo compact />
              </div>
              <div className="leading-tight">
                <div className="font-head text-[15px] font-bold">SoloOps</div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-ink-3">{title}</div>
              </div>
            </div>
            <div className="hidden font-head text-[15px] font-semibold text-ink lg:block">{title}</div>
            <div className="ml-auto flex items-center gap-2">
              <FxPill />
              <CurrencySwitch />
              <NewMenu onPick={setQuick} />
              <NavLink to="/settings" className="rounded-full p-1.5 text-ink-3 hover:bg-slate-100 lg:hidden" aria-label="Settings">
                <Settings className="h-5 w-5" />
              </NavLink>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-4 pb-28 pt-4 lg:px-6 lg:pb-10">
          <Outlet />
        </main>

        {/* Mobile bottom nav */}
        <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white lg:hidden">
          <div className="grid grid-cols-6">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium', isActive ? 'text-brand' : 'text-ink-3')}
              >
                <n.icon className="h-5 w-5" />
                {n.label.replace(' Vault', '')}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>

      {quick === 'job' && <JobForm open onClose={() => setQuick(null)} />}
      {quick === 'invoice' && <InvoiceForm open onClose={() => setQuick(null)} />}
      {quick === 'block' && <BlockForm open onClose={() => setQuick(null)} />}
      {quick === 'task' && <TaskForm open onClose={() => setQuick(null)} />}
    </QuickCtx.Provider>
  );
}
