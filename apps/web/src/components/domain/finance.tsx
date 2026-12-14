import type { BillingType, FircStatus, Invoice, InvoiceStatus } from '@soloops/shared';
import { daysUntil, inrShort, label, money, shortDate } from '../../lib/format.ts';
import { Badge, DetailRow, Icon, cx, type Semantic } from '../ui/index.tsx';

const STATUS_TONE: Record<InvoiceStatus, Semantic> = {
  draft: 'neutral',
  sent: 'info',
  viewed: 'info',
  partially_paid: 'warning',
  paid: 'success',
  overdue: 'danger',
  void: 'neutral',
};

/** Billing arrangement, shown as a chip on each ledger row. */
const BILLING_ICON: Record<BillingType, string> = {
  retainer: 'autorenew',
  hourly: 'schedule',
  milestone: 'flag',
};

/** FIRC / inward-remittance compliance chip (DESIGN.md section 5.5). */
const FIRC_META: Record<FircStatus, { tone: Semantic; text: string; icon: string }> = {
  not_applicable: { tone: 'neutral', text: 'Domestic', icon: 'home' },
  pending_inward: { tone: 'warning', text: 'Pending inward', icon: 'hourglass_top' },
  inward_received: { tone: 'info', text: 'Inward received', icon: 'account_balance' },
  firc_issued: { tone: 'success', text: 'FIRC issued', icon: 'verified' },
};

export function FircBadge({ status }: { status: FircStatus }) {
  const meta = FIRC_META[status];
  return (
    <Badge tone={meta.tone} icon={meta.icon}>
      {meta.text}
    </Badge>
  );
}

export function InvoiceStatusBadge({ invoice }: { invoice: Invoice }) {
  // An unpaid invoice past its due date reads as overdue even if the stored
  // status has not been swept yet.
  const effective: InvoiceStatus =
    invoice.status !== 'paid' &&
    invoice.status !== 'void' &&
    invoice.status !== 'draft' &&
    Date.parse(invoice.dueOn) < Date.now()
      ? 'overdue'
      : invoice.status;
  return (
    <Badge tone={STATUS_TONE[effective]} dot>
      {label(effective)}
    </Badge>
  );
}

/** Ledger row for the invoice list. */
export function InvoiceLedgerRow({
  invoice,
  onClick,
}: {
  invoice: Invoice;
  onClick?: (invoice: Invoice) => void;
}) {
  const overdue =
    invoice.status !== 'paid' && invoice.status !== 'void' && Date.parse(invoice.dueOn) < Date.now();

  return (
    <button
      type="button"
      onClick={() => onClick?.(invoice)}
      disabled={!onClick}
      className={cx(
        'w-full flex items-center gap-space-sm py-space-sm text-left transition-colors',
        onClick ? 'hover:bg-surface-container-low rounded-lg px-space-xs -mx-space-xs' : '',
      )}
    >
      <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-surface-container text-on-surface-variant shrink-0">
        <Icon name="receipt_long" size={17} />
      </div>

      <div className="flex-1 min-w-0">
        <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface truncate">
          {invoice.number}
        </div>
        <div className="font-body-sm text-body-sm text-on-surface-variant truncate">
          {invoice.client?.name ?? 'Unknown client'}
        </div>
        <div className="flex items-center gap-1 mt-1 flex-wrap">
          {/* Billing Type, which the spec lists as a ledger column. */}
          <Badge tone="neutral" icon={BILLING_ICON[invoice.billingType]}>
            {invoice.billingType}
          </Badge>
          <InvoiceStatusBadge invoice={invoice} />
          <FircBadge status={invoice.fircStatus} />
        </div>
      </div>

      <div className="text-right shrink-0">
        <div className="font-label-mono-md text-label-mono-md font-semibold text-on-surface tnum">
          {money(invoice.totalMinor, invoice.currency)}
        </div>
        {invoice.settledInrMinor !== null ? (
          <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
            {'≈'} {inrShort(invoice.settledInrMinor)} in
          </div>
        ) : invoice.fxRateToInr !== null ? (
          <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
            {'≈'} {inrShort(Math.round(invoice.totalMinor * invoice.fxRateToInr))}
          </div>
        ) : null}
        <div
          className={cx(
            'font-label-mono-xs text-label-mono-xs tnum',
            overdue ? 'text-danger font-semibold' : 'text-on-surface-variant',
          )}
        >
          {invoice.status === 'paid' ? `Paid ${shortDate(invoice.paidOn)}` : `Due ${daysUntil(invoice.dueOn)}`}
        </div>
      </div>
    </button>
  );
}

/** Contents of the invoice slide-over: amounts, lines, wire routing, FIRC. */
export function InvoiceDetail({ invoice }: { invoice: Invoice }) {
  const expectedInr =
    invoice.fxRateToInr !== null ? Math.round(invoice.totalMinor * invoice.fxRateToInr) : null;
  const fxGain =
    invoice.settledInrMinor !== null && expectedInr !== null
      ? invoice.settledInrMinor - expectedInr
      : null;

  return (
    <>
      {/* Amount hero */}
      <div className="bg-slate-dark rounded-xl p-space-md text-white">
        <span className="font-label-ui text-label-ui uppercase tracking-wider text-white/60">
          Invoice total
        </span>
        <div className="font-metric-display text-metric-display text-white tnum mt-0.5">
          {money(invoice.totalMinor, invoice.currency, { decimals: true })}
        </div>
        {expectedInr !== null ? (
          <div className="font-label-mono-xs text-label-mono-xs text-white/60 tnum">
            {'≈'} {money(expectedInr, 'INR')} at {invoice.fxRateToInr?.toFixed(2)}
          </div>
        ) : null}
        <div className="flex items-center gap-1 mt-space-sm">
          <InvoiceStatusBadge invoice={invoice} />
          <FircBadge status={invoice.fircStatus} />
        </div>
      </div>

      {/* Line items */}
      <section>
        <h3 className="font-headline-md text-headline-md text-on-surface mb-space-xs">
          Line items
        </h3>
        <div className="divide-y divide-outline-variant/40">
          {invoice.lineItems.map((item, index) => (
            <div key={item.id ?? index} className="flex items-start justify-between gap-space-sm py-space-xs">
              <div className="min-w-0">
                <div className="font-body-md text-body-md text-on-surface">{item.description}</div>
                <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum">
                  {item.quantity} {item.unit}
                  {item.quantity === 1 ? '' : 's'} {'×'}{' '}
                  {money(item.unitPriceMinor, invoice.currency, { decimals: true })}
                </div>
              </div>
              <div className="font-label-mono-md text-label-mono-md text-on-surface tnum shrink-0">
                {money(item.amountMinor ?? 0, invoice.currency)}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Totals */}
      <section className="bg-surface-container-low rounded-xl p-space-md">
        <DetailRow label="Subtotal" value={money(invoice.subtotalMinor, invoice.currency)} />
        <DetailRow
          label={
            invoice.client?.isExport
              ? 'Tax (zero-rated export under LUT)'
              : `Tax (${invoice.taxRatePct}%)`
          }
          value={money(invoice.taxMinor, invoice.currency)}
        />
        <div className="border-t border-outline-variant/60 mt-space-xs pt-space-xs">
          <DetailRow label="Total" value={money(invoice.totalMinor, invoice.currency)} />
        </div>
        {invoice.settledInrMinor !== null ? (
          <>
            <DetailRow label="Settled in INR" value={money(invoice.settledInrMinor, 'INR')} />
            {fxGain !== null ? (
              <DetailRow
                label="Realised FX"
                value={
                  <span className={fxGain >= 0 ? 'text-success-fg' : 'text-danger-fg'}>
                    {fxGain >= 0 ? '+' : ''}
                    {money(fxGain, 'INR')}
                  </span>
                }
              />
            ) : null}
          </>
        ) : null}
      </section>

      {/* Wire routing */}
      {invoice.wireRouting ? (
        <section>
          <h3 className="font-headline-md text-headline-md text-on-surface mb-space-xs">
            Remittance routing
          </h3>
          <div className="bg-surface-container-low rounded-xl p-space-md">
            <DetailRow label="Beneficiary bank" value={invoice.wireRouting.beneficiaryBank ?? '—'} />
            <DetailRow label="SWIFT" value={invoice.wireRouting.swiftCode ?? '—'} />
            <DetailRow
              label="Correspondent"
              value={invoice.wireRouting.correspondentBank ?? '—'}
              mono={false}
            />
            <DetailRow
              label="Account"
              value={
                invoice.wireRouting.accountLast4
                  ? `${'•'.repeat(4)} ${invoice.wireRouting.accountLast4}`
                  : '—'
              }
            />
            <DetailRow label="Purpose code" value={invoice.wireRouting.purposeCode ?? '—'} />
          </div>
        </section>
      ) : null}

      {/* Compliance */}
      <section>
        <h3 className="font-headline-md text-headline-md text-on-surface mb-space-xs">
          Compliance
        </h3>
        <div className="bg-surface-container-low rounded-xl p-space-md">
          <DetailRow label="Issued" value={shortDate(invoice.issuedOn)} />
          <DetailRow label="Due" value={shortDate(invoice.dueOn)} />
          <DetailRow label="FIRC reference" value={invoice.fircReference ?? 'Not issued'} />
        </div>
      </section>

      {invoice.notes ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant">{invoice.notes}</p>
      ) : null}
    </>
  );
}

/** Horizontal snap-scrolling metric pill used in the finance summary strip. */
export function MetricPill({
  caption,
  value,
  secondary,
  tone = 'neutral',
}: {
  caption: string;
  value: string;
  secondary?: string;
  tone?: Semantic;
}) {
  const accent: Record<Semantic, string> = {
    neutral: 'text-on-surface',
    primary: 'text-primary',
    success: 'text-success-fg',
    warning: 'text-warning-fg',
    danger: 'text-danger-fg',
    info: 'text-info-fg',
  };
  return (
    <div className="shrink-0 snap-start min-w-[150px] bg-surface-container-lowest rounded-xl shadow-sm p-space-md">
      <span className="font-label-ui text-label-ui uppercase tracking-wider text-on-surface-variant block truncate">
        {caption}
      </span>
      <div
        className={cx(
          'font-metric-display-mobile text-metric-display-mobile tnum mt-0.5',
          accent[tone],
        )}
      >
        {value}
      </div>
      {secondary ? (
        <div className="font-label-mono-xs text-label-mono-xs text-on-surface-variant tnum truncate">
          {secondary}
        </div>
      ) : null}
    </div>
  );
}
