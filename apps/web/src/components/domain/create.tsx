import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  API_ROUTES,
  JOB_FUNNEL_ORDER,
  type Client,
  type Invoice,
  type Job,
  type Task,
  type TimeBlock,
} from '@soloops/shared';
import { PLANNER_CATEGORIES } from '@soloops/tokens';
import { api } from '../../lib/api.ts';
import { Button, Sheet } from '../ui/index.tsx';
import { Field, FormError, MoneyInput, Select, TextArea, TextInput, today } from '../ui/form.tsx';

/**
 * Create flows.
 *
 * Every POST endpoint on the API existed and was unreachable by clicking, so
 * the app could only read and amend what the seed had produced. These are the
 * forms that close that gap. They are intentionally minimal -- the server's
 * zod contracts are the validation, and its error envelope is what the user
 * sees when something is wrong, so there is no second rulebook here to drift.
 */

const STAGE_OPTIONS = JOB_FUNNEL_ORDER.map((s) => ({
  value: s,
  label: s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
}));

const CURRENCIES = ['USD', 'INR', 'EUR', 'GBP', 'AED', 'SGD'].map((c) => ({ value: c, label: c }));

function useInvalidate(keys: string[]) {
  const qc = useQueryClient();
  return () => keys.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
}

// ---------------------------------------------------------------------------
// New opportunity
// ---------------------------------------------------------------------------

export function NewJobSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [stage, setStage] = useState('sourced');
  const [source, setSource] = useState('job_board');
  const [rateMinor, setRateMinor] = useState<number | null>(null);
  const [currency, setCurrency] = useState('USD');
  const [remote, setRemote] = useState(true);
  const [jdText, setJdText] = useState('');
  const invalidate = useInvalidate(['jobs', 'funnel']);

  const create = useMutation({
    mutationFn: () =>
      api.post<Job>(API_ROUTES.jobs, {
        company,
        role,
        stage,
        source,
        remote,
        ...(rateMinor !== null ? { rate: { minor: rateMinor, currency } } : {}),
        ...(jdText.trim() ? { jdText } : {}),
      }),
    onSuccess: () => {
      invalidate();
      reset();
      onClose();
    },
  });

  const reset = () => {
    setCompany('');
    setRole('');
    setRateMinor(null);
    setJdText('');
    create.reset();
  };

  const valid = company.trim().length > 0 && role.trim().length > 0;

  return (
    <Sheet
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title="New opportunity"
      footer={
        <div className="flex items-center gap-2">
          <Button
            onClick={() => create.mutate()}
            disabled={!valid || create.isPending}
            className="flex-1"
          >
            {create.isPending ? 'Adding…' : 'Add opportunity'}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <FormError error={create.error} />
        <Field label="Company" required>
          <TextInput value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Stripe" />
        </Field>
        <Field label="Role" required>
          <TextInput
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Staff Platform Engineer"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Stage">
            <Select value={stage} onChange={(e) => setStage(e.target.value)} options={STAGE_OPTIONS} />
          </Field>
          <Field label="Source">
            <Select
              value={source}
              onChange={(e) => setSource(e.target.value)}
              // Values are the job_source enum verbatim.
              options={[
                { value: 'job_board', label: 'Job board' },
                { value: 'linkedin', label: 'LinkedIn' },
                { value: 'upwork', label: 'Upwork' },
                { value: 'referral', label: 'Referral' },
                { value: 'inbound', label: 'Inbound' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </Field>
        </div>
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field label="Rate" hint="per hour">
            <MoneyInput
              valueMinor={rateMinor}
              onChangeMinor={setRateMinor}
              currency={currency}
              placeholder="95.00"
            />
          </Field>
          <Field label="Currency">
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} options={CURRENCIES} />
          </Field>
        </div>
        <Field label="Remote">
          <Select
            value={remote ? 'yes' : 'no'}
            onChange={(e) => setRemote(e.target.value === 'yes')}
            options={[
              { value: 'yes', label: 'Remote' },
              { value: 'no', label: 'On-site / hybrid' },
            ]}
          />
        </Field>
        <Field label="Job description" hint="optional, used by the Studio">
          <TextArea
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste the JD to tailor against it later."
          />
        </Field>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// Log time
// ---------------------------------------------------------------------------

export function LogTimeSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(PLANNER_CATEGORIES[1]?.id ?? 'client_delivery');
  const [onDate, setOnDate] = useState(today());
  const [startsAt, setStartsAt] = useState('09:00');
  const [minutes, setMinutes] = useState(60);
  const [billable, setBillable] = useState(true);
  const invalidate = useInvalidate(['planner']);

  const create = useMutation({
    mutationFn: () => {
      // The API takes an absolute start and end, not a date plus a duration.
      // Built from the local date and time the user picked, so a block at
      // 09:00 means 09:00 where they are.
      const start = new Date(`${onDate}T${startsAt}:00`);
      const end = new Date(start.getTime() + minutes * 60_000);
      return api.post<TimeBlock>(`${API_ROUTES.planner}/blocks`, {
        title,
        category,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        billable,
        status: 'planned',
      });
    },
    onSuccess: () => {
      invalidate();
      setTitle('');
      create.reset();
      onClose();
    },
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Log time"
      footer={
        <Button
          onClick={() => create.mutate()}
          disabled={title.trim().length === 0 || create.isPending}
          className="flex-1"
        >
          {create.isPending ? 'Saving…' : 'Add block'}
        </Button>
      }
    >
      <div className="space-y-3">
        <FormError error={create.error} />
        <Field label="What" required>
          <TextInput
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Client sprint — ingestion pipeline"
          />
        </Field>
        <Field label="Category">
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={PLANNER_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
          />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Date">
            <TextInput type="date" value={onDate} onChange={(e) => setOnDate(e.target.value)} />
          </Field>
          <Field label="Start">
            <TextInput type="time" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Minutes">
            <TextInput
              type="number"
              min={5}
              step={5}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value) || 0)}
              className="font-mono tabular-nums"
            />
          </Field>
        </div>
        <Field label="Billable" hint="billable blocks can be invoiced">
          <Select
            value={billable ? 'yes' : 'no'}
            onChange={(e) => setBillable(e.target.value === 'yes')}
            options={[
              { value: 'yes', label: 'Billable' },
              { value: 'no', label: 'Not billable' },
            ]}
          />
        </Field>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// New task
// ---------------------------------------------------------------------------

export function NewTaskSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(PLANNER_CATEGORIES[0]?.id ?? 'job_hunt');
  const [priority, setPriority] = useState('normal');
  const [dueOn, setDueOn] = useState('');
  const invalidate = useInvalidate(['planner']);

  const create = useMutation({
    mutationFn: () =>
      api.post<Task>(`${API_ROUTES.planner}/tasks`, {
        title,
        category,
        priority,
        ...(dueOn ? { dueOn } : {}),
      }),
    onSuccess: () => {
      invalidate();
      setTitle('');
      setDueOn('');
      create.reset();
      onClose();
    },
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New task"
      footer={
        <Button
          onClick={() => create.mutate()}
          disabled={title.trim().length === 0 || create.isPending}
          className="flex-1"
        >
          {create.isPending ? 'Saving…' : 'Add task'}
        </Button>
      }
    >
      <div className="space-y-3">
        <FormError error={create.error} />
        <Field label="Task" required>
          <TextInput value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Follow up with recruiter" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              options={PLANNER_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
            />
          </Field>
          <Field label="Priority">
            <Select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              // Values are the task_priority enum verbatim.
              options={[
                { value: 'low', label: 'Low' },
                { value: 'normal', label: 'Normal' },
                { value: 'high', label: 'High' },
                { value: 'urgent', label: 'Urgent' },
              ]}
            />
          </Field>
        </div>
        <Field label="Due" hint="optional">
          <TextInput type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// New invoice
// ---------------------------------------------------------------------------

export function NewInvoiceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [clientId, setClientId] = useState('');
  const [issuedOn, setIssuedOn] = useState(today());
  const [dueOn, setDueOn] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [description, setDescription] = useState('Consulting services');
  const [quantity, setQuantity] = useState(1);
  const [unit, setUnit] = useState('hour');
  const [unitPriceMinor, setUnitPriceMinor] = useState<number | null>(null);
  const invalidate = useInvalidate(['invoices', 'invoice-summary', 'tax']);

  const clientsQuery = useQuery({
    queryKey: ['clients'],
    queryFn: () => api.get<{ items: Client[] }>(`${API_ROUTES.invoices}/clients`),
    enabled: open,
  });
  const clients = clientsQuery.data?.items ?? [];
  const client = clients.find((c) => c.id === clientId);

  const create = useMutation({
    mutationFn: () =>
      api.post<Invoice>(API_ROUTES.invoices, {
        clientId,
        issuedOn,
        dueOn: dueOn || issuedOn,
        currency,
        // Export clients are zero-rated under an LUT; sending a non-zero rate
        // for one is rejected by the API, so don't offer the choice here.
        taxRatePct: 0,
        lineItems: [
          {
            description,
            quantity,
            unit,
            unitPriceMinor: unitPriceMinor ?? 0,
            timeBlockIds: [],
          },
        ],
      }),
    onSuccess: () => {
      invalidate();
      create.reset();
      onClose();
    },
  });

  const valid = clientId !== '' && unitPriceMinor !== null && unitPriceMinor > 0;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New invoice"
      footer={
        <Button onClick={() => create.mutate()} disabled={!valid || create.isPending} className="flex-1">
          {create.isPending ? 'Creating…' : 'Create draft'}
        </Button>
      }
    >
      <div className="space-y-3">
        <FormError error={create.error} />
        {clients.length === 0 && !clientsQuery.isLoading ? (
          <div className="rounded-lg border border-outline bg-surface-container-lowest px-3 py-2 text-xs text-on-surface-variant">
            No clients yet. Add one below before invoicing.
          </div>
        ) : null}
        <Field label="Client" required>
          <Select
            value={clientId}
            onChange={(e) => {
              setClientId(e.target.value);
              const next = clients.find((c) => c.id === e.target.value);
              if (next) setCurrency(next.currency);
            }}
            options={[
              { value: '', label: clientsQuery.isLoading ? 'Loading…' : 'Select a client' },
              ...clients.map((c) => ({ value: c.id, label: `${c.name} (${c.countryCode})` })),
            ]}
          />
        </Field>
        <NewClientInline onCreated={(c) => { setClientId(c.id); setCurrency(c.currency); }} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Issued">
            <TextInput type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
          <Field label="Due" hint="defaults to issue date">
            <TextInput type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        </div>
        <Field label="Description" required>
          <TextInput value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Qty">
            <TextInput
              type="number"
              min={0.25}
              step={0.25}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value) || 0)}
              className="font-mono tabular-nums"
            />
          </Field>
          <Field label="Unit">
            <Select
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              options={[
                { value: 'hour', label: 'Hours' },
                { value: 'day', label: 'Days' },
                { value: 'month', label: 'Months' },
                { value: 'item', label: 'Items' },
              ]}
            />
          </Field>
          <Field label="Rate" required>
            <MoneyInput valueMinor={unitPriceMinor} onChangeMinor={setUnitPriceMinor} placeholder="95.00" />
          </Field>
        </div>
        {unitPriceMinor !== null ? (
          <div className="rounded-lg bg-surface-container-lowest px-3 py-2 text-xs text-on-surface-variant">
            Total{' '}
            <span className="font-mono tabular-nums text-on-surface">
              {currency} {((unitPriceMinor * quantity) / 100).toFixed(2)}
            </span>
            {client?.isExport ? ' · zero-rated export under LUT' : null}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

/** Inline client creation, so an empty client list is not a dead end. */
function NewClientInline({ onCreated }: { onCreated: (c: Client) => void }) {
  const [openForm, setOpenForm] = useState(false);
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('US');
  const [currency, setCurrency] = useState('USD');
  const [isExport, setIsExport] = useState(true);
  const qc = useQueryClient();

  const create = useMutation({
    mutationFn: () =>
      api.post<Client>(`${API_ROUTES.invoices}/clients`, {
        name,
        countryCode,
        currency,
        isExport,
      }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['clients'] });
      onCreated(c);
      setName('');
      setOpenForm(false);
    },
  });

  if (!openForm) {
    return (
      <button
        type="button"
        onClick={() => setOpenForm(true)}
        className="text-xs font-medium text-primary hover:underline"
      >
        + Add a client
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-outline bg-surface-container-lowest p-3">
      <FormError error={create.error} />
      <Field label="Client name" required>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Northwind Analytics" />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Country">
          <TextInput
            value={countryCode}
            maxLength={2}
            onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label="Currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)} options={CURRENCIES} />
        </Field>
        <Field label="Export">
          <Select
            value={isExport ? 'yes' : 'no'}
            onChange={(e) => setIsExport(e.target.value === 'yes')}
            options={[
              { value: 'yes', label: 'Export' },
              { value: 'no', label: 'Domestic' },
            ]}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button
          onClick={() => create.mutate()}
          disabled={name.trim().length === 0 || create.isPending}
          className="flex-1"
        >
          {create.isPending ? 'Saving…' : 'Save client'}
        </Button>
        <Button variant="ghost" onClick={() => setOpenForm(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
