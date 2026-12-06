import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Client, Currency, Invoice } from '@soloops/shared';
import { api } from '../lib/api';
import { addDays, isoDate, money, toMinor } from '../lib/format';
import { CURRENCIES } from '../lib/meta';
import { useAction, useClients } from '../lib/queries';
import { Button, Field, Input, Select, Sheet, Textarea, Toggle } from '../ui/kit';

type Line = { description: string; quantity: string; unit: 'hour' | 'day' | 'month' | 'item'; price: string };

export function InvoiceForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const clients = useClients();
  const [clientId, setClientId] = useState('');
  const [newClient, setNewClient] = useState(false);
  const [nc, setNc] = useState({ name: '', countryCode: 'US', currency: 'USD' as Currency, isExport: true, email: '' });
  const [billingType, setBillingType] = useState<'hourly' | 'retainer' | 'milestone'>('hourly');
  const [issuedOn, setIssuedOn] = useState(isoDate());
  const [dueOn, setDueOn] = useState(addDays(isoDate(), 15));
  const [currency, setCurrency] = useState<Currency>('USD');
  const [taxRate, setTaxRate] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([{ description: '', quantity: '1', unit: 'hour', price: '' }]);

  const list = clients.data ?? [];
  useEffect(() => {
    if (!clientId && list.length) setClientId(list[0]!.id);
    if (!clients.isLoading && list.length === 0) setNewClient(true);
  }, [clients.isLoading, list.length, clientId, list]);

  // Invoice currency follows the client's billing currency.
  useEffect(() => {
    const c = list.find((x) => x.id === clientId);
    if (c && !newClient) {
      setCurrency(c.currency);
      setTaxRate(c.isExport ? '0' : '18');
    }
  }, [clientId, newClient, list]);
  useEffect(() => {
    if (newClient) {
      setCurrency(nc.currency);
      setTaxRate(nc.isExport ? '0' : '18');
    }
  }, [newClient, nc.currency, nc.isExport]);

  const subtotal = useMemo(
    () => lines.reduce((s, l) => s + Math.round((Number(l.quantity) || 0) * toMinor(l.price || '0')), 0),
    [lines],
  );
  const tax = Math.round((subtotal * (Number(taxRate) || 0)) / 100);

  const save = useAction(
    async () => {
      let cid = clientId;
      if (newClient) {
        const c = await api.post<Client>('/invoices/clients', {
          name: nc.name.trim(),
          countryCode: nc.countryCode.trim().toUpperCase(),
          currency: nc.currency,
          isExport: nc.isExport,
          email: nc.email.trim() || null,
        });
        cid = c.id;
      }
      return api.post<Invoice>('/invoices', {
        clientId: cid,
        billingType,
        issuedOn,
        dueOn,
        currency,
        taxRatePct: Number(taxRate) || 0,
        notes: notes.trim() || null,
        lineItems: lines
          .filter((l) => l.description.trim())
          .map((l) => ({
            description: l.description.trim(),
            quantity: Number(l.quantity) || 1,
            unit: l.unit,
            unitPriceMinor: toMinor(l.price || '0'),
          })),
      });
    },
    { invalidate: [['invoices'], ['clients'], ['tax']], success: (r: Invoice) => `Invoice ${r.number} created` },
  );

  const valid =
    (newClient ? nc.name.trim() && nc.countryCode.trim().length === 2 : !!clientId) &&
    lines.some((l) => l.description.trim() && toMinor(l.price || '0') > 0);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      wide
      title="Create invoice"
      footer={
        <>
          <span className="mr-auto self-center font-mono text-[13px]">
            Total <b>{money(subtotal + tax, currency, { decimals: true })}</b>
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} disabled={!valid} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            Create draft
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Client</span>
            {list.length > 0 && (
              <button className="text-[12px] font-medium text-brand" onClick={() => setNewClient((v) => !v)}>
                {newClient ? 'Pick existing' : '+ New client'}
              </button>
            )}
          </div>
          {newClient ? (
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
              <Field label="Name" className="col-span-2">
                <Input value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} placeholder="Acme Corp" />
              </Field>
              <Field label="Country (2-letter)">
                <Input maxLength={2} value={nc.countryCode} onChange={(e) => setNc({ ...nc, countryCode: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Billing currency">
                <Select value={nc.currency} onChange={(e) => setNc({ ...nc, currency: e.target.value as Currency })}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Email">
                <Input type="email" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} />
              </Field>
              <div className="flex items-end justify-between gap-2 pb-1">
                <span className="text-[12px] text-ink-2">Export (LUT, 0% GST)</span>
                <Toggle checked={nc.isExport} onChange={(v) => setNc({ ...nc, isExport: v })} label="Export client" />
              </div>
            </div>
          ) : (
            <Select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.currency}
                  {c.isExport ? ' · export' : ''}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Billing">
            <Select value={billingType} onChange={(e) => setBillingType(e.target.value as typeof billingType)}>
              <option value="hourly">Hourly</option>
              <option value="retainer">Retainer</option>
              <option value="milestone">Milestone</option>
            </Select>
          </Field>
          <Field label="Currency">
            <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Issued">
            <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
          <Field label="Due">
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        </div>

        <div className="space-y-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">Line items</span>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-12 gap-1.5">
              <Input className="col-span-12 sm:col-span-5" placeholder="Description" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
              <Input className="col-span-3 sm:col-span-2" inputMode="decimal" placeholder="Qty" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />
              <Select className="col-span-3 sm:col-span-2" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value as Line['unit'] })}>
                <option value="hour">hr</option>
                <option value="day">day</option>
                <option value="month">mo</option>
                <option value="item">item</option>
              </Select>
              <Input className="col-span-5 sm:col-span-2" inputMode="decimal" placeholder="Unit price" value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} />
              <button
                className="col-span-1 flex items-center justify-center text-ink-4 hover:text-rose-600 disabled:opacity-30"
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                aria-label="Remove line"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <Button variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => setLines((ls) => [...ls, { description: '', quantity: '1', unit: 'hour', price: '' }])}>
            Add line
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Tax rate %" hint="0 for LUT exports; 18 for domestic GST">
            <Input inputMode="decimal" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
          </Field>
          <div className="flex flex-col justify-end gap-0.5 rounded-md bg-slate-50 px-3 py-2 font-mono text-[12px]">
            <div className="flex justify-between"><span className="text-ink-3">Subtotal</span>{money(subtotal, currency, { decimals: true })}</div>
            <div className="flex justify-between"><span className="text-ink-3">Tax</span>{money(tax, currency, { decimals: true })}</div>
          </div>
        </div>
        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms, PO number..." />
        </Field>
      </div>
    </Sheet>
  );
}
