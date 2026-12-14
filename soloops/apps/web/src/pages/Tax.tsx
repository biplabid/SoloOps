import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Gavel, Info, Plus, Receipt, Scale, Settings2, Trash2 } from 'lucide-react';
import type { AdvanceTaxInstalment, DeductionCategory, TaxSnapshot } from '@soloops/shared';
import { api } from '../lib/api';
import { financialYear, isoDate, longDate, money, shortDate, toMinor } from '../lib/format';
import { DEDUCTION, DEDUCTION_CATEGORIES } from '../lib/meta';
import { useAction, useDeductions, useTax } from '../lib/queries';
import { Badge, Bar, Button, Card, CardHead, cx, Empty, ErrorBox, Field, Input, PageHead, Select, Sheet, Spinner, Toggle } from '../ui/kit';

const inr = (m: number | null | undefined) => money(m, 'INR');

function AdvancePayment({ fy, q, onClose }: { fy: string; q: AdvanceTaxInstalment; onClose: () => void }) {
  const [amount, setAmount] = useState(q.shortfallInrMinor > 0 ? String(q.shortfallInrMinor / 100) : '');
  const [paidOn, setPaidOn] = useState(isoDate());
  const [challan, setChallan] = useState('');
  const [bsr, setBsr] = useState('');
  const save = useAction(
    () =>
      api.post('/tax/advance-tax', {
        financialYear: fy,
        quarter: q.quarter,
        paidOn,
        amountInrMinor: toMinor(amount),
        challanNumber: challan.trim(),
        bsrCode: bsr.trim() || undefined,
      }),
    { invalidate: [['tax']], success: `${q.quarter} payment recorded` },
  );
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Advance tax · ${q.quarter} (due ${longDate(q.dueOn)})`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} disabled={!toMinor(amount || '0') || !challan.trim()} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Save challan
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount paid (₹)">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Paid on">
          <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label="Challan / CIN">
          <Input value={challan} onChange={(e) => setChallan(e.target.value)} />
        </Field>
        <Field label="BSR code">
          <Input value={bsr} onChange={(e) => setBsr(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function SettingsSheet({ fy, snap, onClose }: { fy: string; snap: TaxSnapshot; onClose: () => void }) {
  const [f, setF] = useState({
    lutActive: snap.gst.lutActive,
    lutReference: snap.gst.lutReference ?? '',
    lutValidTo: snap.gst.lutValidTo ?? '',
    gstin: '',
    savingsPot: String(snap.advanceTax.savingsPotInrMinor / 100),
    preferredRegime: snap.regimeComparison.recommended as 'new' | 'old',
    cashPct: '0',
  });
  const save = useAction(
    () =>
      api.put('/tax/settings', {
        financialYear: fy,
        lutActive: f.lutActive,
        lutReference: f.lutReference.trim() || null,
        lutValidTo: f.lutValidTo || null,
        ...(f.gstin.trim() ? { gstin: f.gstin.trim() } : {}),
        savingsPotInrMinor: toMinor(f.savingsPot || '0'),
        preferredRegime: f.preferredRegime,
        cashReceiptsPct: Math.max(0, Math.min(1, (Number(f.cashPct) || 0) / 100)),
      }),
    { invalidate: [['tax']], success: 'Tax settings saved' },
  );
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Tax settings · FY ${fy}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2 flex items-center justify-between rounded-md bg-slate-50 px-3 py-2">
          <span className="text-[13px] text-ink-2">LUT active (zero-rated exports)</span>
          <Toggle checked={f.lutActive} onChange={(v) => setF({ ...f, lutActive: v })} label="LUT active" />
        </div>
        <Field label="LUT ARN / reference">
          <Input value={f.lutReference} onChange={(e) => setF({ ...f, lutReference: e.target.value })} />
        </Field>
        <Field label="LUT valid till">
          <Input type="date" value={f.lutValidTo} onChange={(e) => setF({ ...f, lutValidTo: e.target.value })} />
        </Field>
        <Field label="GSTIN" hint="Leave blank to keep the current value">
          <Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} />
        </Field>
        <Field label="Tax savings pot (₹)" hint="Money already parked for tax">
          <Input inputMode="decimal" value={f.savingsPot} onChange={(e) => setF({ ...f, savingsPot: e.target.value })} />
        </Field>
        <Field label="Preferred regime">
          <Select value={f.preferredRegime} onChange={(e) => setF({ ...f, preferredRegime: e.target.value as 'new' | 'old' })}>
            <option value="new">New regime</option>
            <option value="old">Old regime</option>
          </Select>
        </Field>
        <Field label="Cash receipts %" hint="Affects the higher 44ADA ceiling">
          <Input inputMode="decimal" value={f.cashPct} onChange={(e) => setF({ ...f, cashPct: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  );
}

function DeductionForm({ fy, onClose }: { fy: string; onClose: () => void }) {
  const [f, setF] = useState({ vendor: '', category: 'cloud_ai_subscriptions' as DeductionCategory, description: '', incurredOn: isoDate(), amount: '', claimable: '100', gst: '' });
  const save = useAction(
    () =>
      api.post('/tax/deductions', {
        financialYear: fy,
        vendor: f.vendor.trim(),
        category: f.category,
        description: f.description.trim() || null,
        incurredOn: f.incurredOn,
        amountInrMinor: toMinor(f.amount),
        claimablePct: Math.max(0, Math.min(1, (Number(f.claimable) || 0) / 100)),
        gstCreditInrMinor: f.gst ? toMinor(f.gst) : null,
      }),
    { invalidate: [['tax']], success: 'Expense logged' },
  );
  return (
    <Sheet
      open
      onClose={onClose}
      title="Log business expense"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} disabled={!f.vendor.trim() || !toMinor(f.amount || '0')} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Vendor" className="col-span-2">
          <Input autoFocus value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} placeholder="Anthropic, AWS, WeWork..." />
        </Field>
        <Field label="Category" className="col-span-2">
          <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as DeductionCategory })}>
            {DEDUCTION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {DEDUCTION[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (₹)">
          <Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        </Field>
        <Field label="Date">
          <Input type="date" value={f.incurredOn} onChange={(e) => setF({ ...f, incurredOn: e.target.value })} />
        </Field>
        <Field label="Business use %" hint="e.g. 40 for a shared laptop">
          <Input inputMode="decimal" value={f.claimable} onChange={(e) => setF({ ...f, claimable: e.target.value })} />
        </Field>
        <Field label="GST credit (₹)">
          <Input inputMode="decimal" value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} />
        </Field>
        <Field label="Description" className="col-span-2">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  );
}

const STATUS_TONE = { paid: 'good', due_soon: 'warn', overdue: 'bad', upcoming: 'muted' } as const;

export function TaxPage() {
  // Only FYs with a seeded tax_rule_sets row compute; that is the current one.
  const fy = financialYear();
  const tax = useTax(fy);
  const deductions = useDeductions(fy);
  const [payQ, setPayQ] = useState<AdvanceTaxInstalment | null>(null);
  const [settings, setSettings] = useState(false);
  const [addExp, setAddExp] = useState(false);
  const del = useAction((id: string) => api.del(`/tax/deductions/${id}`), { invalidate: [['tax']], success: 'Expense removed' });
  const t = tax.data;

  return (
    <div className="space-y-4">
      <PageHead
        title="Compliance & tax vault"
        sub="Indian solo consulting desk · Section 44ADA presumptive"
        right={
          <>
            <Badge tone="brand">FY {fy}</Badge>
            <Button icon={<Settings2 className="h-4 w-4" />} disabled={!t} onClick={() => setSettings(true)}>
              Settings
            </Button>
          </>
        }
      />

      {tax.error && <ErrorBox error={tax.error} onRetry={() => tax.refetch()} />}
      {tax.isLoading || !t ? (
        !tax.error && <Spinner />
      ) : (
        <>
          {t.alerts.map((a) => (
            <div
              key={a.code}
              className={cx(
                'flex items-start gap-2 rounded-lg border p-3 text-[13px]',
                a.severity === 'danger' ? 'border-rose-200 bg-rose-50 text-rose-800' : a.severity === 'warning' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900',
              )}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1">{a.message}</span>
              {a.dueOn && <span className="font-mono text-[11px]">{shortDate(a.dueOn)}</span>}
            </div>
          ))}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Gross receipts vs Sec 44ADA</span>
                <Badge tone={t.presumptive.breached ? 'bad' : 'good'}>{t.presumptive.breached ? 'Limit breached' : 'Safe under 44ADA'}</Badge>
              </div>
              <div className="flex flex-wrap items-baseline gap-1">
                <span className="font-mono text-[26px] font-semibold">{inr(t.grossReceiptsInrMinor)}</span>
                <span className="font-mono text-[13px] text-ink-3">/ {money(t.presumptive.applicableLimitInrMinor, 'INR')}</span>
              </div>
              <div className="my-2">
                <Bar value={t.presumptive.utilisationPct} tone={t.presumptive.breached ? 'bad' : t.presumptive.utilisationPct > 80 ? 'warn' : 'brand'} />
              </div>
              <div className="flex justify-between font-mono text-[11px]">
                <span>{t.presumptive.utilisationPct.toFixed(1)}% utilised</span>
                <span className="text-emerald-700">{inr(t.presumptive.headroomInrMinor)} headroom</span>
              </div>
              <div className="mt-3 flex items-center justify-between rounded-md bg-brand-soft p-3">
                <div>
                  <div className="text-[13px] font-medium">{Math.round(t.presumptive.profitRate * 100)}% presumptive profit rule</div>
                  <div className="text-[11px] text-ink-3">Deemed profit; no books or audit needed</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-semibold uppercase text-ink-3">Taxable base</div>
                  <div className="font-mono text-[15px] font-semibold text-brand">{inr(t.presumptive.deemedProfitInrMinor)}</div>
                </div>
              </div>
              {t.receiptsSource === 'invoices' && <p className="mt-2 text-[11px] text-ink-4">Receipts are the INR credited against invoices paid this FY.</p>}
            </Card>

            <Card>
              <CardHead
                icon={<Gavel className="h-4 w-4" />}
                title={<span className="font-mono">{inr(t.gst.exportTurnoverInrMinor)} export turnover</span>}
                sub="GST zero-rated exports"
                right={<Badge tone={t.gst.lutActive ? 'good' : 'warn'}>{t.gst.lutActive ? 'LUT active' : 'No LUT'}</Badge>}
              />
              <div className="space-y-1.5 rounded-md bg-slate-50 p-3 text-[12px]">
                <div className="flex justify-between"><span className="text-ink-3">LUT reference</span><span className="font-mono text-brand">{t.gst.lutReference ?? '—'}</span></div>
                <div className="flex justify-between"><span className="text-ink-3">Valid till</span><span className="font-mono">{longDate(t.gst.lutValidTo)}</span></div>
                <div className="flex justify-between"><span className="text-ink-3">Domestic threshold</span><span className="font-mono">{inr(t.gst.thresholdInrMinor)}</span></div>
                <div className="flex justify-between"><span className="text-ink-3">FIRC pending</span><span className="font-mono">{t.gst.pendingFircCount}</span></div>
              </div>
              <div className="mt-2"><Bar value={t.gst.utilisationPct} tone={t.gst.registrationRequired ? 'warn' : 'good'} /></div>
              <p className="mt-1 text-[11px] text-ink-3">{t.gst.registrationRequired ? 'Turnover is past the threshold: GST registration required.' : 'Below the GST registration threshold.'}</p>
            </Card>
          </div>

          <Card>
            <CardHead
              icon={<Scale className="h-4 w-4" />}
              title="Regime arbitrage"
              sub="New vs old regime on your presumptive income"
              right={t.regimeComparison.savingInrMinor > 0 && <Badge tone="good">Save {inr(t.regimeComparison.savingInrMinor)}</Badge>}
            />
            <div className="grid grid-cols-2 gap-3">
              {([
                ['New regime', t.regimeComparison.newRegime, 'new'],
                ['Old regime', t.regimeComparison.oldRegime, 'old'],
              ] as const).map(([l, r, k]) => (
                <div key={k} className={cx('rounded-md border p-3', t.regimeComparison.recommended === k ? 'border-brand bg-brand-soft' : 'border-line bg-slate-50')}>
                  <div className="flex items-center justify-between">
                    <span className={cx('text-[12px] font-medium', t.regimeComparison.recommended === k ? 'text-brand' : 'text-ink-2')}>{l}</span>
                    {t.regimeComparison.recommended === k && <CheckCircle2 className="h-4 w-4 text-brand" />}
                  </div>
                  <div className="font-mono text-[20px] font-semibold">{inr(r.totalTaxInrMinor)}</div>
                  <div className="font-mono text-[10px] text-ink-3">
                    {r.effectiveRatePct.toFixed(1)}% effective · taxable {inr(r.taxableIncomeInrMinor)}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHead
              icon={<Clock className="h-4 w-4" />}
              title="Advance tax schedule"
              sub={`Estimated liability ${inr(t.advanceTax.estimatedAnnualLiabilityInrMinor)} · paid ${inr(t.advanceTax.paidToDateInrMinor)}`}
            />
            <div className="mb-3 flex items-center justify-between rounded-md bg-emerald-50 px-3 py-2 text-[12px]">
              <span>
                Tax savings pot <b className="font-mono">{inr(t.advanceTax.savingsPotInrMinor)}</b>
              </span>
              <Badge tone="good">{Math.round(t.advanceTax.setAsidePct)}% set aside</Badge>
            </div>
            <div className="space-y-2">
              {t.advanceTax.instalments.map((q) => (
                <div key={q.quarter} className={cx('flex items-center gap-3 rounded-md border p-3', q.status === 'overdue' ? 'border-rose-200 bg-rose-50/50' : q.status === 'due_soon' ? 'border-amber-200 bg-amber-50/50' : 'border-line')}>
                  {q.status === 'paid' ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" /> : <Clock className="h-5 w-5 shrink-0 text-ink-4" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-medium">
                        {q.quarter} instalment ({Math.round(q.cumulativeShare * 100)}%)
                      </span>
                      <Badge tone={STATUS_TONE[q.status]}>{q.status === 'due_soon' ? `Due in ${q.daysToDue}d` : q.status.replace('_', ' ')}</Badge>
                    </div>
                    <div className="truncate font-mono text-[11px] text-ink-3">
                      Due {longDate(q.dueOn)}
                      {q.challanNumber ? ` · CIN ${q.challanNumber}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-[13px] font-semibold">{inr(q.dueInrMinor)}</div>
                    <div className={cx('font-mono text-[10px]', q.shortfallInrMinor > 0 ? 'text-rose-700' : 'text-emerald-700')}>
                      {q.shortfallInrMinor > 0 ? `${inr(q.shortfallInrMinor)} short` : q.paidInrMinor ? `Paid ${inr(q.paidInrMinor)}` : 'Nothing due'}
                    </div>
                  </div>
                  <Button variant="micro" onClick={() => setPayQ(q)}>
                    Challan
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHead
              icon={<Receipt className="h-4 w-4" />}
              title="Operating expenses"
              sub={`Claimable ${inr(t.deductions.totalClaimableInrMinor)} · for GST ITC and the books-vs-44ADA check`}
              right={
                <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAddExp(true)}>
                  Expense
                </Button>
              }
            />
            {t.presumptive.actualExpensesBeatPresumptive && (
              <div className="mb-3 flex items-start gap-2 rounded-md bg-amber-50 p-2.5 text-[12px] text-amber-900">
                <Info className="mt-0.5 h-4 w-4 shrink-0" /> Your actual expenses exceed the deemed 50%. Regular books may beat 44ADA; worth a CA review.
              </div>
            )}
            {deductions.isLoading ? (
              <Spinner />
            ) : deductions.data?.items.length ? (
              <ul className="divide-y divide-line">
                {deductions.data.items.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{d.vendor}</div>
                      <div className="truncate text-[11px] text-ink-3">
                        {DEDUCTION[d.category]} · {shortDate(d.incurredOn)}
                        {d.claimablePct < 1 ? ` · ${Math.round(d.claimablePct * 100)}% business` : ''}
                      </div>
                    </div>
                    <span className="font-mono text-[13px] font-semibold">{inr(d.amountInrMinor)}</span>
                    <button
                      className="text-ink-4 hover:text-rose-600"
                      aria-label="Delete expense"
                      onClick={() => confirm(`Remove ${d.vendor}?`) && del.mutate(d.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="No expenses logged">Log subscriptions, hardware and coworking so the tax picture is complete.</Empty>
            )}
          </Card>

          <p className="rounded-md border border-line bg-white p-3 text-[11px] leading-4 text-ink-3">{t.disclaimer}</p>
        </>
      )}

      {payQ && <AdvancePayment fy={fy} q={payQ} onClose={() => setPayQ(null)} />}
      {settings && t && <SettingsSheet fy={fy} snap={t} onClose={() => setSettings(false)} />}
      {addExp && <DeductionForm fy={fy} onClose={() => setAddExp(false)} />}
    </div>
  );
}
