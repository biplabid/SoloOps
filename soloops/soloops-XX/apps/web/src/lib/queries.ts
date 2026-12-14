import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  Client,
  CvBlock,
  CvProfile,
  CvTailorResponse,
  Deduction,
  DeductionList,
  DocumentList,
  DriveStatus,
  FxRate,
  Invoice,
  InvoiceList,
  InvoiceSummary,
  Job,
  JobEvent,
  JobFunnel,
  JobList,
  PlannerResponse,
  Task,
  TaxSnapshot,
  TimeBlock,
  TimerSession,
} from '@soloops/shared';
import { api } from './api';
import { useToast } from '../ui/toast';
import { errorText } from './api';

export const qk = {
  fx: ['fx'] as const,
  summary: ['invoices', 'summary'] as const,
  invoices: (q: object) => ['invoices', 'list', q] as const,
  invoice: (id: string) => ['invoices', 'one', id] as const,
  clients: ['clients'] as const,
  funnel: ['jobs', 'funnel'] as const,
  jobs: (q: object) => ['jobs', 'list', q] as const,
  jobEvents: (id: string) => ['jobs', 'events', id] as const,
  planner: (q: object) => ['planner', q] as const,
  timer: ['planner', 'timer'] as const,
  tax: (fy?: string) => ['tax', fy ?? 'current'] as const,
  deductions: (fy?: string) => ['tax', 'deductions', fy ?? 'current'] as const,
  profile: ['cv', 'profile'] as const,
  tailorHistory: ['cv', 'history'] as const,
  drive: ['drive'] as const,
  documents: ['documents'] as const,
};

/* ---------------------------------------------------------------- reads -- */

export const useFx = () =>
  useQuery({ queryKey: qk.fx, queryFn: () => api.get<FxRate>('/invoices/fx'), staleTime: 30 * 60_000 });

export const useInvoiceSummary = () =>
  useQuery({ queryKey: qk.summary, queryFn: () => api.get<InvoiceSummary>('/invoices/summary') });

export const useInvoices = (q: Record<string, string | number | undefined> = {}) =>
  useQuery({ queryKey: qk.invoices(q), queryFn: () => api.get<InvoiceList>('/invoices', q) });

export const useInvoice = (id: string | null) =>
  useQuery({ queryKey: qk.invoice(id ?? ''), queryFn: () => api.get<Invoice>(`/invoices/${id}`), enabled: !!id });

export const useClients = () =>
  useQuery({
    queryKey: qk.clients,
    queryFn: async () => {
      const r = await api.get<Client[] | { items: Client[] }>('/invoices/clients');
      return Array.isArray(r) ? r : r.items;
    },
  });

export const useFunnel = () =>
  useQuery({ queryKey: qk.funnel, queryFn: () => api.get<JobFunnel>('/jobs/funnel') });

export const useJobs = (q: Record<string, string | number | boolean | undefined> = {}) =>
  useQuery({ queryKey: qk.jobs(q), queryFn: () => api.get<JobList>('/jobs', { limit: 200, ...q }) });

export const useJobEvents = (id: string | null) =>
  useQuery({
    queryKey: qk.jobEvents(id ?? ''),
    queryFn: async () => {
      const r = await api.get<JobEvent[] | { items: JobEvent[] }>(`/jobs/${id}/events`);
      return Array.isArray(r) ? r : r.items;
    },
    enabled: !!id,
  });

export const usePlanner = (q: { from?: string; to?: string; view?: string }) =>
  useQuery({ queryKey: qk.planner(q), queryFn: () => api.get<PlannerResponse>('/planner', q) });

export const useTimer = () =>
  useQuery({
    queryKey: qk.timer,
    queryFn: () => api.get<TimerSession | null | { activeTimer: TimerSession | null }>('/planner/timer'),
    select: (r) => (r && 'activeTimer' in r ? r.activeTimer : (r as TimerSession | null)),
  });

export const useTax = (fy?: string) =>
  useQuery({ queryKey: qk.tax(fy), queryFn: () => api.get<TaxSnapshot>('/tax', { financialYear: fy }) });

export const useDeductions = (fy?: string) =>
  useQuery({
    queryKey: qk.deductions(fy),
    queryFn: () => api.get<DeductionList>('/tax/deductions', { financialYear: fy, limit: 200 }),
  });

export const useProfile = () =>
  useQuery({ queryKey: qk.profile, queryFn: () => api.get<CvProfile>('/cv/profile') });

export const useTailorHistory = () =>
  useQuery({
    queryKey: qk.tailorHistory,
    queryFn: async () => {
      const r = await api.get<TailorRun[] | { items: TailorRun[] }>('/cv/tailor/history');
      return Array.isArray(r) ? r : r.items;
    },
  });

export const useDrive = () =>
  useQuery({ queryKey: qk.drive, queryFn: () => api.get<DriveStatus>('/drive/status') });

export const useDocuments = () =>
  useQuery({ queryKey: qk.documents, queryFn: () => api.get<DocumentList>('/documents', { limit: 100 }) });

/* --------------------------------------------------------------- writes -- */

/**
 * A mutation that toasts its outcome and invalidates the given query
 * prefixes. Every write in the app goes through this, so a failed save is
 * never silent.
 */
export function useAction<TVars, TRes = unknown>(
  fn: (v: TVars) => Promise<TRes>,
  opts: { invalidate: QueryKey[]; success?: string | ((r: TRes) => string) },
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      for (const key of opts.invalidate) void qc.invalidateQueries({ queryKey: key });
      const msg = typeof opts.success === 'function' ? opts.success(r) : opts.success;
      if (msg) toast(msg, 'ok');
    },
    onError: (e) => toast(errorText(e), 'error'),
  });
}

/** Row shape of GET /api/cv/tailor/history. */
export interface TailorRun {
  id: string;
  jobId: string | null;
  company: string | null;
  role: string | null;
  tone: string;
  atsScore: number;
  projectedAtsScore: number;
  llmUsed: boolean;
  model: string | null;
  createdAt: string;
}

/**
 * Live seconds on a timer. The API already reports elapsed time as of the
 * response, so a running session only adds the time since it was fetched.
 */
export function timerElapsed(t: TimerSession, fetchedAt: number, now = Date.now()): number {
  if (t.stoppedAt || t.pausedAt) return t.elapsedSeconds;
  return t.elapsedSeconds + Math.max(0, (now - fetchedAt) / 1000);
}

export type { CvTailorResponse };
export type { Client, CvBlock, Deduction, Invoice, Job, Task, TimeBlock, TimerSession };
