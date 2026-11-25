import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { API_ROUTES, type Deduction, type SoloOpsDocument } from '@soloops/shared';
import { api } from '../../lib/api.ts';
import { Button, Icon, Sheet } from '../ui/index.tsx';
import {
  Field,
  FileInput,
  FormError,
  MoneyInput,
  Select,
  TextInput,
  today,
} from '../ui/form.tsx';

/**
 * Write actions for the Tax & Compliance Vault, which was read-only.
 *
 * Both of these feed the computation rather than just decorating it: a
 * recorded challan is what turns an instalment from `overdue` into `paid`,
 * and a deduction is what the books-vs-presumptive comparison comes from.
 */

/** The API takes the quarter as 'Q1'..'Q4', not a number. */
const QUARTERS = [
  { value: 'Q1', label: 'Q1 — 15 Jun (15%)' },
  { value: 'Q2', label: 'Q2 — 15 Sep (45%)' },
  { value: 'Q3', label: 'Q3 — 15 Dec (75%)' },
  { value: 'Q4', label: 'Q4 — 15 Mar (100%)' },
];

export function RecordChallanSheet({
  open,
  onClose,
  financialYear,
  defaultQuarter,
}: {
  open: boolean;
  onClose: () => void;
  financialYear: string;
  defaultQuarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}) {
  const [quarter, setQuarter] = useState<string>(defaultQuarter ?? 'Q3');
  const [paidOn, setPaidOn] = useState(today());
  const [amountMinor, setAmountMinor] = useState<number | null>(null);
  const [challanNumber, setChallanNumber] = useState('');
  const [receipt, setReceipt] = useState<{
    filename: string;
    mimeType: string;
    contentBase64: string;
  } | null>(null);
  const qc = useQueryClient();

  const record = useMutation({
    mutationFn: async () => {
      await api.post(`${API_ROUTES.tax}/advance-tax`, {
        financialYear,
        quarter,
        paidOn,
        amountInrMinor: amountMinor ?? 0,
        challanNumber,
      });
      // The challan scan is a separate artifact; file it only if one was
      // attached, and never let a failed upload lose the recorded payment.
      if (receipt) {
        await api.post<SoloOpsDocument>(API_ROUTES.documents, {
          kind: 'tax_receipt',
          ...receipt,
        });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tax'] });
      void qc.invalidateQueries({ queryKey: ['documents'] });
      setChallanNumber('');
      setAmountMinor(null);
      setReceipt(null);
      record.reset();
      onClose();
    },
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Record advance tax challan"
      footer={
        <Button
          variant="primary"
          onClick={() => record.mutate()}
          disabled={amountMinor === null || challanNumber.trim() === '' || record.isPending}
          loading={record.isPending}
          className="w-full"
        >
          Record payment
        </Button>
      }
    >
      <div className="space-y-3">
        <FormError error={record.error} />
        <Field label="Instalment" required>
          <Select value={quarter} onChange={(e) => setQuarter(e.target.value)} options={QUARTERS} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paid on" required>
            <TextInput type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
          <Field label="Amount" required>
            <MoneyInput
              valueMinor={amountMinor}
              onChangeMinor={setAmountMinor}
              currency="INR"
              placeholder="0.00"
            />
          </Field>
        </div>
        {/* Required by the API: a recorded payment with no challan reference
            is not evidence of anything at assessment time. */}
        <Field label="Challan / BSR reference" required>
          <TextInput
            value={challanNumber}
            onChange={(e) => setChallanNumber(e.target.value)}
            placeholder="0510308-00123-28112026"
          />
        </Field>
        <Field label="Challan receipt" hint="filed in Drive">
          <FileInput onFile={setReceipt} disabled={record.isPending} />
        </Field>
        {receipt ? (
          <p className="flex items-center gap-1 text-[11px] text-on-surface-variant">
            <Icon name="attach_file" size={14} />
            {receipt.filename}
          </p>
        ) : null}
        <p className="text-[11px] text-outline">
          Recording a challan updates the instalment status and the amount set aside.
        </p>
      </div>
    </Sheet>
  );
}

export function NewDeductionSheet({
  open,
  onClose,
  financialYear,
}: {
  open: boolean;
  onClose: () => void;
  financialYear: string;
}) {
  const [category, setCategory] = useState('cloud_ai_subscriptions');
  const [vendor, setVendor] = useState('');
  const [incurredOn, setIncurredOn] = useState(today());
  const [amountMinor, setAmountMinor] = useState<number | null>(null);
  const [claimablePct, setClaimablePct] = useState('100');
  const [receipt, setReceipt] = useState<{
    filename: string;
    mimeType: string;
    contentBase64: string;
  } | null>(null);
  const qc = useQueryClient();

  const create = useMutation({
    mutationFn: async () => {
      const deduction = await api.post<Deduction>(`${API_ROUTES.tax}/deductions`, {
        financialYear,
        category,
        vendor,
        incurredOn,
        amountInrMinor: amountMinor ?? 0,
        claimablePct: Math.max(0, Math.min(100, Number(claimablePct) || 0)) / 100,
      });
      // Attaching the receipt to the deduction also sets its receipt_url, so
      // the expense row shows an attachment indicator.
      if (receipt) {
        await api.post<SoloOpsDocument>(API_ROUTES.documents, {
          kind: 'tax_receipt',
          deductionId: deduction.id,
          ...receipt,
        });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tax'] });
      void qc.invalidateQueries({ queryKey: ['deductions'] });
      setVendor('');
      setAmountMinor(null);
      setReceipt(null);
      create.reset();
      onClose();
    },
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add business expense"
      footer={
        <Button
          variant="primary"
          onClick={() => create.mutate()}
          disabled={vendor.trim() === '' || amountMinor === null || create.isPending}
          loading={create.isPending}
          className="w-full"
        >
          Add expense
        </Button>
      }
    >
      <div className="space-y-3">
        <FormError error={create.error} />
        <Field label="Category" required>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            // These values are the DeductionCategory enum verbatim; inventing
            // friendlier ones here would 422 on every submit.
            options={[
              { value: 'cloud_ai_subscriptions', label: 'Cloud / AI subscriptions' },
              { value: 'hardware', label: 'Hardware' },
              { value: 'coworking_internet', label: 'Coworking / internet' },
              { value: 'software_licenses', label: 'Software licenses' },
              { value: 'professional_fees', label: 'Professional fees' },
              { value: 'travel', label: 'Travel' },
              { value: 'training', label: 'Training' },
              { value: 'other', label: 'Other' },
            ]}
          />
        </Field>
        <Field label="Vendor" required>
          <TextInput value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Google Cloud" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Incurred on" required>
            <TextInput type="date" value={incurredOn} onChange={(e) => setIncurredOn(e.target.value)} />
          </Field>
          <Field label="Amount" required>
            <MoneyInput
              valueMinor={amountMinor}
              onChangeMinor={setAmountMinor}
              currency="INR"
              placeholder="0.00"
            />
          </Field>
        </div>
        <Field label="Claimable %" hint="share used for business">
          <TextInput
            type="number"
            min={0}
            max={100}
            value={claimablePct}
            onChange={(e) => setClaimablePct(e.target.value)}
            className="font-mono tabular-nums"
          />
        </Field>
        <Field label="Receipt" hint="filed in Drive">
          <FileInput onFile={setReceipt} disabled={create.isPending} />
        </Field>
        {receipt ? (
          <p className="flex items-center gap-1 text-[11px] text-on-surface-variant">
            <Icon name="attach_file" size={14} />
            {receipt.filename}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
