import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { API_ROUTES, type Invoice, type SoloOpsDocument } from '@soloops/shared';
import { api, apiUrl } from '../../lib/api.ts';
import { Badge, Button, Icon } from '../ui/index.tsx';
import { Field, FormError, MoneyInput, Select, TextInput, today } from '../ui/form.tsx';

/**
 * The actions on an invoice: download the PDF, file it in Drive, and record
 * settlement.
 *
 * "Mark Paid & Record FX Rate" is the one the spec names, and it is the only
 * place the system learns what actually landed in the bank -- `/api/tax`
 * computes presumptive receipts from settled INR, not from invoiced totals,
 * so without this screen the tax module has nothing to work from.
 */
export function InvoiceActions({
  invoice,
  onUpdated,
  firc,
}: {
  invoice: Invoice;
  onUpdated: (updated: Invoice) => void;
  firc: { pending: boolean; onMark: () => void };
}) {
  const [payOpen, setPayOpen] = useState(false);
  const [paidOn, setPaidOn] = useState(today());
  const [settledInrMinor, setSettledInrMinor] = useState<number | null>(null);
  const [fxRate, setFxRate] = useState<string>(invoice.fxRateToInr?.toString() ?? '');
  const [fircStatus, setFircStatus] = useState(
    invoice.fircStatus === 'not_applicable' ? 'not_applicable' : 'inward_received',
  );
  const [driveDoc, setDriveDoc] = useState<SoloOpsDocument | null>(null);

  const settled = invoice.status === 'paid';

  const pay = useMutation({
    mutationFn: () =>
      api.post<Invoice>(`${API_ROUTES.invoices}/${invoice.id}/payment`, {
        paidOn,
        settledInrMinor: settledInrMinor ?? 0,
        ...(fxRate.trim() ? { fxRateToInr: Number.parseFloat(fxRate) } : {}),
        fircStatus,
      }),
    onSuccess: (updated) => {
      onUpdated(updated);
      setPayOpen(false);
    },
  });

  const toDrive = useMutation({
    mutationFn: () => api.post<SoloOpsDocument>(`${API_ROUTES.invoices}/${invoice.id}/drive`),
    onSuccess: setDriveDoc,
  });

  // Pre-fill what the invoice already implies, so the common case is one tap.
  const suggestInr =
    invoice.fxRateToInr !== null ? Math.round(invoice.totalMinor * invoice.fxRateToInr) : null;

  if (payOpen) {
    return (
      <div className="space-y-3">
        <FormError error={pay.error} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid on" required>
            <TextInput type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
          <Field label="FX rate" hint="to INR">
            <TextInput
              type="number"
              step="0.0001"
              value={fxRate}
              onChange={(e) => setFxRate(e.target.value)}
              placeholder="83.2000"
              className="font-mono tabular-nums"
            />
          </Field>
        </div>
        <Field label="Settled in INR" hint="what actually credited" required>
          <MoneyInput
            valueMinor={settledInrMinor}
            onChangeMinor={setSettledInrMinor}
            currency="INR"
            placeholder="0.00"
          />
        </Field>
        {suggestInr !== null && settledInrMinor === null ? (
          <button
            type="button"
            onClick={() => setSettledInrMinor(suggestInr)}
            className="text-xs font-medium text-primary hover:underline"
          >
            Use the rate pinned at issue ({(suggestInr / 100).toFixed(2)})
          </button>
        ) : null}
        <Field label="FIRC status">
          <Select
            value={fircStatus}
            onChange={(e) => setFircStatus(e.target.value)}
            options={[
              { value: 'not_applicable', label: 'Not applicable' },
              { value: 'pending_inward', label: 'Pending inward' },
              { value: 'inward_received', label: 'Inward received' },
              { value: 'firc_issued', label: 'FIRC issued' },
            ]}
          />
        </Field>
        <div className="flex gap-2">
          <Button
            variant="primary"
            onClick={() => pay.mutate()}
            disabled={settledInrMinor === null || pay.isPending}
            loading={pay.isPending}
            className="flex-1"
          >
            Record payment
          </Button>
          <Button variant="ghost" onClick={() => setPayOpen(false)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {driveDoc?.webViewLink ? (
        <a
          href={driveDoc.webViewLink}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-xs font-medium text-success-fg hover:underline"
        >
          <Icon name="cloud_done" size={16} />
          Filed in Drive &mdash; open
        </a>
      ) : null}
      <FormError error={toDrive.error} />

      {!settled ? (
        <Button variant="primary" icon="payments" onClick={() => setPayOpen(true)} className="w-full">
          Mark Paid &amp; Record FX Rate
        </Button>
      ) : invoice.fircStatus === 'inward_received' ? (
        <Button
          variant="primary"
          icon="verified"
          onClick={firc.onMark}
          loading={firc.pending}
          className="w-full"
        >
          Mark FIRC issued
        </Button>
      ) : invoice.fircStatus === 'pending_inward' ? (
        <Badge tone="warning" icon="hourglass_top">
          Awaiting inward remittance
        </Badge>
      ) : null}

      <div className="flex gap-2">
        {/* A plain link, not fetch(): the browser handles the download and the
            bytes never pass through JS. */}
        <a
          href={apiUrl(`${API_ROUTES.invoices}/${invoice.id}/pdf`, { download: '1' })}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-surface-container px-3 h-9 text-sm text-on-surface shadow-sm hover:bg-surface-container-high"
        >
          <Icon name="download" size={16} />
          PDF
        </a>
        <Button
          icon="cloud_upload"
          onClick={() => toDrive.mutate()}
          loading={toDrive.isPending}
          className="flex-1"
        >
          {driveDoc ? 'Re-file' : 'Save to Drive'}
        </Button>
      </div>
    </div>
  );
}
