import { useState } from 'react';
import { ArrowRightLeft, BadgeCheck, CloudUpload, FileDown, IndianRupee, Landmark, Plus, Search, Send, Trash2 } from 'lucide-react';
import type { FircStatus, Invoice, InvoiceStatus } from '@soloops/shared';
import { api } from '../lib/api';
import { useDisplay } from '../lib/display';
import { financialYear, initials, isoDate, longDate, money, shortDate, toMinor } from '../lib/format';
import { FIRC, INVOICE_STATUS } from '../lib/meta';
import { useAction, useFx, useInvoice, useInvoices, useInvoiceSummary } from '../lib/queries';
import { Badge, Button, Card, CardHead, cx, Empty, ErrorBox, Field, Input, Metric, PageHead, Select, Sheet, Spinner } from '../ui/kit';
import { InvoiceForm } from '../forms/InvoiceForm';

function PaymentForm({ inv, onDone }: { inv: Invoice; onDone: () => void }) {
  const fx = useFx();
  const rate = inv.currency === 'INR' ? 1 : inv.fxRateToInr ?? (inv.currency === 'USD' ? fx.data?.rate : undefined) ?? 0;
  const [paidOn, setPaidOn] = useState(isoDate());
  const [settled, setSettled] = useState(rate ? String(Math.round((inv.totalMinor / 100) * rate)) : '');
  const [firc, setFirc] = useState<FircStatus>(inv.currency === 'INR' ? 'not_applicable' : 'inward_received');
  const [ref, setRef] = useState('');
  const record = useAction(
    () =>
      api.post(`/invoices/${inv.id}/payment`, {
        paidOn,
        settledInrMinor: toMinor(settled),
        fircStatus: firc,
        fircReference: ref.trim() || undefined,
      }),
    { invalidate: [['invoices'], ['tax']], success: 'Payment recorded' },
  );
  const settledMinor = toMinor(settled || '0');
  const effective = inv.totalMinor ? settledMinor / inv.totalMinor : 0;
  return (
    <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">Record payment &amp; FX</div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Credited on">
          <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="INR credited" hint={inv.currency !== 'INR' && effective ? `Effective rate ${effective.toFixed(2)}` : undefined}>
          <Input inputMode="decimal" value={settled} onChange={(e) => setSettled(e.target.value)} />
        </Field>
        <Field label="FIRC status">
          <Select value={firc} onChange={(e) => setFirc(e.target.value as FircStatus)}>
            {(Object.keys(FIRC) as FircStatus[]).map((s) => (
              <option key={s} value={s}>
                {FIRC[s].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="FIRC / BRC ref">
          <Input value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
      </div>
      <Button variant="primary" busy={record.isPending} disabled={!settledMinor} onClick={() => record.mutate(undefined, { onSuccess: onDone })}>
        Save payment
      </Button>
    </div>
  );
}

function InvoiceDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useInvoice(id);
  const [paying, setPaying] = useState(false);
  const inv = q.data;
  const patch = useAction((p: Record<string, unknown>) => api.patch(`/invoices/${id}`, p), { invalidate: [['invoices'], ['tax']], success: 'Invoice updated' });
  const drive = useAction(() => api.post<{ webViewLink?: string | null; state?: string }>(`/invoices/${id}/drive`), {
    invalidate: [['documents']],
    success: (d) => (d?.state === 'stored' ? 'Saved to Google Drive' : 'Queued for Drive upload'),
  });
  const remove = useAction(() => api.del(`/invoices/${id}`), { invalidate: [['invoices'], ['tax']], success: 'Invoice deleted' });

  return (
    <Sheet
      open
      wide
      onClose={onClose}
      title={inv ? `${inv.number} · ${inv.client?.name ?? ''}` : 'Invoice'}
      footer={
        inv && (
          <>
            <Button
              variant="danger"
              className="mr-auto"
              icon={<Trash2 className="h-4 w-4" />}
              busy={remove.isPending}
              onClick={() => confirm(`Delete ${inv.number}?`) && remove.mutate(undefined, { onSuccess: onClose })}
            >
              Delete
            </Button>
            <a href={`/api/invoices/${id}/pdf`} target="_blank" rel="noreferrer">
              <Button icon={<FileDown className="h-4 w-4" />}>PDF</Button>
            </a>
            <Button icon={<CloudUpload className="h-4 w-4" />} busy={drive.isPending} onClick={() => drive.mutate(undefined)}>
              Drive
            </Button>
            {inv.status === 'draft' && (
              <Button variant="primary" icon={<Send className="h-4 w-4" />} busy={patch.isPending} onClick={() => patch.mutate({ status: 'sent' })}>
                Mark sent
              </Button>
            )}
            {inv.status !== 'paid' && inv.status !== 'void' && inv.status !== 'draft' && (
              <Button variant="primary" icon={<IndianRupee className="h-4 w-4" />} onClick={() => setPaying(true)}>
                Record payment
              </Button>
            )}
          </>
        )
      }
    >
      {q.isLoading || !inv ? (
        q.error ? <ErrorBox error={q.error} /> : <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={INVOICE_STATUS[inv.status].tone} dot>
              {INVOICE_STATUS[inv.status].label}
            </Badge>
            <Badge tone={FIRC[inv.fircStatus].tone}>{FIRC[inv.fircStatus].label}</Badge>
            <Badge tone="muted">{inv.billingType}</Badge>
            {inv.client?.isExport && <Badge tone="brand">LUT export</Badge>}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
            {[
              ['Issued', longDate(inv.issuedOn)],
              ['Due', longDate(inv.dueOn)],
              ['FX at issue', inv.fxRateToInr ? inv.fxRateToInr.toFixed(2) : '—'],
              ['Paid', inv.paidOn ? longDate(inv.paidOn) : '—'],
            ].map(([l, v]) => (
              <div key={l} className="rounded-md bg-slate-50 px-2.5 py-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">{l}</div>
                <div className="font-mono">{v}</div>
              </div>
            ))}
          </div>

          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-line bg-slate-50 text-left text-[10px] uppercase tracking-wider text-ink-3">
                <th className="px-2 py-1.5">Item</th>
                <th className="px-2 py-1.5 text-right">Qty</th>
                <th className="px-2 py-1.5 text-right">Price</th>
                <th className="px-2 py-1.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {inv.lineItems.map((l, i) => (
                <tr key={l.id ?? i} className="border-b border-line">
                  <td className="px-2 py-1.5">{l.description}</td>
                  <td className="px-2 py-1.5 text-right font-mono">
                    {l.quantity} {l.unit}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono">{money(l.unitPriceMinor, inv.currency, { decimals: true })}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{money(l.amountMinor ?? Math.round(l.quantity * l.unitPriceMinor), inv.currency, { decimals: true })}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-mono">
              <tr>
                <td colSpan={3} className="px-2 pt-2 text-right text-ink-3">Subtotal</td>
                <td className="px-2 pt-2 text-right">{money(inv.subtotalMinor, inv.currency, { decimals: true })}</td>
              </tr>
              <tr>
                <td colSpan={3} className="px-2 text-right text-ink-3">Tax ({inv.taxRatePct}%)</td>
                <td className="px-2 text-right">{money(inv.taxMinor, inv.currency, { decimals: true })}</td>
              </tr>
              <tr className="text-[14px] font-semibold">
                <td colSpan={3} className="px-2 pt-1 text-right">Total</td>
                <td className="px-2 pt-1 text-right">{money(inv.totalMinor, inv.currency, { decimals: true })}</td>
              </tr>
            </tfoot>
          </table>

          {inv.settledInrMinor !== null && (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-800">INR credited</div>
                <div className="font-mono text-[16px] font-semibold text-emerald-800">{money(inv.settledInrMinor, 'INR')}</div>
              </div>
              <div className="rounded-md border border-line bg-slate-50 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-3">Realised FX gain</div>
                <div className={cx('font-mono text-[16px] font-semibold', (inv.fxGainInrMinor ?? 0) < 0 ? 'text-rose-700' : 'text-ink')}>
                  {money(inv.fxGainInrMinor, 'INR')}
                </div>
              </div>
            </div>
          )}

          {paying && <PaymentForm inv={inv} onDone={() => setPaying(false)} />}

          {inv.currency !== 'INR' && inv.status === 'paid' && inv.fircStatus !== 'firc_issued' && (
            <Button icon={<BadgeCheck className="h-4 w-4" />} busy={patch.isPending} onClick={() => patch.mutate({ fircStatus: 'firc_issued' })}>
              Mark FIRC issued
            </Button>
          )}
          {inv.notes && <p className="rounded-md bg-slate-50 p-3 text-[12px] text-ink-2">{inv.notes}</p>}
        </div>
      )}
    </Sheet>
  );
}

export function FinancePage() {
  const { show } = useDisplay();
  const summary = useInvoiceSummary();
  const fx = useFx();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useInvoices({ q: q || undefined, status: status || undefined, limit: 100 });
  const s = summary.data;

  return (
    <div className="space-y-4">
      <PageHead
        title="Income & FX ledger"
        sub={`FY ${financialYear()} cross-border vault`}
        right={
          <>
            {fx.data && (
              <span className="inline-flex items-center gap-1.5 rounded border border-line bg-white px-2 py-1 font-mono text-[11px]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> FX live {fx.data.rate.toFixed(2)}
              </span>
            )}
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
              Create invoice
            </Button>
          </>
        }
      />

      {summary.error && <ErrorBox error={summary.error} onRetry={() => summary.refetch()} />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Total billed" value={s ? show(s.totalBilledMinor, s.billedCurrency, true) : '—'} sub={s ? `${shortDate(s.periodFrom)} – ${shortDate(s.periodTo)}` : undefined} />
        <Metric label="Collected (INR)" tone="good" value={s ? show(s.collectedInrMinor, 'INR', true) : '—'} sub={s ? `FX gain ${show(s.realisedFxGainInrMinor, 'INR', true)}` : undefined} />
        <Metric label="Outstanding" value={s ? show(s.outstandingMinor, s.billedCurrency, true) : '—'} />
        <Metric
          label="Overdue"
          tone={s && s.overdueCount ? 'bad' : 'ink'}
          value={s ? show(s.overdueMinor, s.billedCurrency, true) : '—'}
          badge={s ? <Badge tone={s.overdueCount ? 'bad' : 'muted'}>{s.overdueCount} inv</Badge> : null}
        />
      </div>

      {s && (
        <Card>
          <CardHead icon={<Landmark className="h-4 w-4" />} title="Foreign remittance pipeline" right={<Badge tone={s.pendingFircCount ? 'warn' : 'good'}>{s.pendingFircCount} FIRC pending</Badge>} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {s.pipeline.map((p, i) => (
              <div key={p.stage} className="flex items-center gap-2 rounded-md bg-slate-50 px-3 py-2">
                {i > 0 && <ArrowRightLeft className="hidden h-3.5 w-3.5 text-ink-4 sm:block" />}
                <div>
                  <div className="text-[11px] font-medium capitalize text-ink-2">{p.stage.replace(/_/g, ' ')}</div>
                  <div className="font-mono text-[16px] font-semibold">{p.count}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-ink-4" />
          <Input className="pl-8" placeholder="Search client, invoice #, FIRC" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="!w-auto" value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus | '')}>
          <option value="">All statuses</option>
          {(Object.keys(INVOICE_STATUS) as InvoiceStatus[]).map((st) => (
            <option key={st} value={st}>
              {INVOICE_STATUS[st].label}
            </option>
          ))}
        </Select>
      </div>

      <Card pad={false}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-head text-[17px] font-semibold">Ledger</h2>
          <span className="font-mono text-[11px] text-ink-3">{list.data?.total ?? 0} invoices</span>
        </div>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <div className="p-4">
            <ErrorBox error={list.error} onRetry={() => list.refetch()} />
          </div>
        ) : !list.data?.items.length ? (
          <div className="p-4">
            <Empty title={q || status ? 'No matching invoices' : 'No invoices yet'} action={!q && !status ? <Button variant="primary" onClick={() => setCreating(true)}>Create your first invoice</Button> : undefined}>
              Invoices capture FX at issue and track inward remittance through to FIRC.
            </Empty>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.items.map((inv) => (
              <li key={inv.id}>
                <button onClick={() => setOpenId(inv.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-soft font-mono text-[12px] font-semibold text-brand">
                    {initials(inv.client?.name ?? '?')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-head text-[14px] font-semibold">{inv.client?.name}</span>
                      <span className="shrink-0 font-mono text-[13px] font-semibold">{money(inv.totalMinor, inv.currency, { decimals: true })}</span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 text-[12px] text-ink-3">
                      <span className="truncate font-mono">
                        {inv.number} · {inv.billingType}
                      </span>
                      {inv.currency !== 'INR' && inv.fxRateToInr && (
                        <span className="shrink-0 font-mono text-[11px] text-emerald-700">
                          @{inv.fxRateToInr.toFixed(2)} → {money(inv.settledInrMinor ?? Math.round(inv.totalMinor * inv.fxRateToInr), 'INR')}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge tone={INVOICE_STATUS[inv.status].tone} dot>
                        {INVOICE_STATUS[inv.status].label}
                      </Badge>
                      {inv.fircStatus !== 'not_applicable' && <Badge tone={FIRC[inv.fircStatus].tone}>{FIRC[inv.fircStatus].label}</Badge>}
                      <span className="ml-auto font-mono text-[11px] text-ink-3">{inv.paidOn ? `Settled ${shortDate(inv.paidOn)}` : `Due ${shortDate(inv.dueOn)}`}</span>
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && <InvoiceForm open onClose={() => setCreating(false)} />}
      {openId && <InvoiceDetail id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
