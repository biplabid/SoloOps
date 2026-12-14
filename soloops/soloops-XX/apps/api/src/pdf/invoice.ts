import type { Client, Invoice } from '@soloops/shared';
import {
  ACCENT,
  CONTENT_WIDTH,
  DANGER,
  FAINT,
  INK,
  MARGIN,
  MUTED,
  Pdf,
  RULE,
  SUCCESS,
  dateLong,
  money,
} from './layout.ts';

/** Who is issuing the invoice: the user, plus their statutory identifiers. */
export interface Issuer {
  displayName: string;
  email: string | null;
  countryCode: string;
  gstin: string | null;
  pan: string | null;
  lutActive: boolean;
  lutReference: string | null;
  lutValidTo: string | null;
}

export interface InvoicePdfInput {
  invoice: Invoice;
  client: Client;
  issuer: Issuer;
}

/** Status is printed in its own colour so a glance tells you where it stands. */
const STATUS_COLOUR: Record<string, typeof SUCCESS> = {
  paid: SUCCESS,
  partially_paid: ACCENT,
  overdue: DANGER,
  void: FAINT,
};

const UNIT_LABEL: Record<string, string> = {
  hour: 'hrs',
  day: 'days',
  month: 'months',
  item: 'items',
};

/**
 * Render a consulting invoice.
 *
 * Two things here are statutory rather than cosmetic, and both are driven by
 * data rather than hardcoded: the zero-rated export declaration (printed only
 * when the client is an export client and an LUT is actually on file), and the
 * INR conversion block (printed from the rate pinned at issue, never a live
 * rate, so a reprint of an old invoice shows the same numbers it showed then).
 */
export async function renderInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  const { invoice, client, issuer } = input;
  const pdf = await Pdf.create({
    title: `Invoice ${invoice.number}`,
    author: issuer.displayName,
    subject: `Invoice ${invoice.number} for ${client.name}`,
    // The invoice's own updated-at, so re-rendering unchanged data produces
    // identical bytes and the Drive layer can skip a pointless upload.
    date: new Date(invoice.updatedAt),
  });

  // ---- Header -------------------------------------------------------------
  pdf.text('INVOICE', { size: 22, bold: true, color: INK });
  pdf.gap(2);
  pdf.text(invoice.number, { size: 11, color: MUTED });

  // Right-aligned issuer block, drawn absolutely so it sits beside the title.
  const rightCol = CONTENT_WIDTH * 0.45;
  const rightX = MARGIN + CONTENT_WIDTH - rightCol;
  let ry = MARGIN;
  const rightLine = (text: string, bold?: boolean, size = 9) => {
    if (!text) return;
    pdf.at(text, rightX, ry, { size, bold, color: bold ? INK : MUTED, width: rightCol, align: 'right' });
    ry += size * 1.45;
  };
  rightLine(issuer.displayName, true, 12);
  if (issuer.email) rightLine(issuer.email);
  if (issuer.gstin) rightLine(`GSTIN ${issuer.gstin}`);
  if (issuer.pan) rightLine(`PAN ${issuer.pan}`);
  rightLine(`Country ${issuer.countryCode}`);

  pdf.gap(16);
  pdf.rule({ color: INK, thickness: 1.5 });
  pdf.gap(18);

  // ---- Bill-to and dates --------------------------------------------------
  const halfA = CONTENT_WIDTH * 0.55;
  const halfB = CONTENT_WIDTH * 0.45 - 10;
  const billTo: string[] = [client.legalName || client.name];
  if (client.legalName && client.legalName !== client.name) billTo.push(`(${client.name})`);
  billTo.push(...client.addressLines);
  billTo.push(client.countryCode);
  if (client.taxId) billTo.push(`Tax ID ${client.taxId}`);

  const meta: Array<{ label: string; value: string; color?: typeof SUCCESS }> = [
    { label: 'Issued', value: dateLong(invoice.issuedOn) },
    { label: 'Due', value: dateLong(invoice.dueOn) },
    {
      label: 'Status',
      value: invoice.status.replace(/_/g, ' ').toUpperCase(),
      color: STATUS_COLOUR[invoice.status] ?? MUTED,
    },
    { label: 'Currency', value: invoice.currency },
  ];
  if (invoice.paidOn) meta.push({ label: 'Paid', value: dateLong(invoice.paidOn) });

  const yBefore = pdf.top;
  pdf.text('BILL TO', { size: 8, bold: true, color: FAINT, width: halfA });
  pdf.gap(4);
  pdf.text(billTo.join('\n'), { size: 10, width: halfA, lineHeight: 13.5 });
  const leftHeight = pdf.top - yBefore;

  // Reset to the top of this band and lay the meta column beside it.
  pdf.gap(-(pdf.top - yBefore));
  pdf.text('DETAILS', { size: 8, bold: true, color: FAINT, x: MARGIN + halfA + 10, width: halfB });
  pdf.gap(4);
  const metaX = MARGIN + halfA + 10;
  for (const { label, value, color } of meta) {
    const before = pdf.top;
    pdf.text(label, { size: 10, x: metaX, width: 58, color: FAINT });
    // Draw the value on the same baseline the label just used.
    pdf.gap(-(pdf.top - before));
    pdf.text(value, {
      size: 10,
      x: metaX + 62,
      width: halfB - 62,
      color: color ?? INK,
      bold: color !== undefined,
    });
  }
  const rightHeight = pdf.top - yBefore;

  // Align the cursor below whichever column is taller.
  pdf.gap(Math.max(0, leftHeight - rightHeight));
  pdf.gap(22);

  // ---- Line items ---------------------------------------------------------
  const cols = {
    description: CONTENT_WIDTH - 72 - 86 - 96 - 30,
    qty: 72,
    rate: 86,
    amount: 96,
  };
  pdf.row(
    [
      { text: 'DESCRIPTION', width: cols.description, bold: true, size: 8, color: FAINT },
      { text: 'QTY', width: cols.qty, align: 'right', bold: true, size: 8, color: FAINT },
      { text: 'RATE', width: cols.rate, align: 'right', bold: true, size: 8, color: FAINT },
      { text: 'AMOUNT', width: cols.amount, align: 'right', bold: true, size: 8, color: FAINT },
    ],
    { size: 8 },
  );
  pdf.gap(4);
  pdf.rule();
  pdf.gap(8);

  for (const item of invoice.lineItems) {
    const amount = item.amountMinor ?? Math.round(item.quantity * item.unitPriceMinor);
    pdf.row([
      { text: item.description, width: cols.description },
      {
        text: `${item.quantity % 1 === 0 ? item.quantity : item.quantity.toFixed(2)} ${
          UNIT_LABEL[item.unit] ?? item.unit
        }`,
        width: cols.qty,
        align: 'right',
        color: MUTED,
      },
      {
        text: money(item.unitPriceMinor, invoice.currency),
        width: cols.rate,
        align: 'right',
        color: MUTED,
      },
      { text: money(amount, invoice.currency), width: cols.amount, align: 'right' },
    ]);
    pdf.gap(6);
    pdf.rule({ color: RULE, thickness: 0.4 });
    pdf.gap(6);
  }

  // ---- Totals -------------------------------------------------------------
  pdf.gap(6);
  const labelW = CONTENT_WIDTH - 140;
  const totalRow = (label: string, value: string, opts: { bold?: boolean; size?: number } = {}) => {
    pdf.row([
      {
        text: label,
        width: labelW,
        align: 'right',
        color: opts.bold ? INK : MUTED,
        bold: opts.bold,
        size: opts.size,
      },
      {
        text: value,
        width: 140,
        align: 'right',
        bold: opts.bold,
        size: opts.size,
      },
    ]);
    pdf.gap(4);
  };

  totalRow('Subtotal', money(invoice.subtotalMinor, invoice.currency));
  const taxLabel =
    invoice.taxRatePct === 0
      ? 'Tax (zero-rated export)'
      : `Tax (${invoice.taxRatePct}%)`;
  totalRow(taxLabel, money(invoice.taxMinor, invoice.currency));
  pdf.gap(2);
  pdf.rule({ color: INK, thickness: 1, x: MARGIN + labelW - 10, width: 150 });
  pdf.gap(8);
  totalRow('TOTAL DUE', money(invoice.totalMinor, invoice.currency), { bold: true, size: 13 });

  // ---- INR conversion -----------------------------------------------------
  if (invoice.fxRateToInr && invoice.currency !== 'INR') {
    pdf.gap(14);
    const inrAtIssue = Math.round(invoice.totalMinor * invoice.fxRateToInr);
    pdf.text('INR EQUIVALENT', { size: 8, bold: true, color: FAINT });
    pdf.gap(5);
    const lines = [
      `Rate pinned at issue    1 ${invoice.currency} = INR ${invoice.fxRateToInr.toFixed(4)}`,
      `Invoiced value          ${money(inrAtIssue, 'INR')}`,
    ];
    if (invoice.settledInrMinor !== null) {
      lines.push(`Actually credited       ${money(invoice.settledInrMinor, 'INR')}`);
    }
    if (invoice.fxGainInrMinor !== null) {
      const sign = invoice.fxGainInrMinor >= 0 ? '+' : '-';
      lines.push(
        `Realised FX ${invoice.fxGainInrMinor >= 0 ? 'gain' : 'loss'}      ${sign}${money(
          Math.abs(invoice.fxGainInrMinor),
          'INR',
        )}`,
      );
    }
    pdf.text(lines.join('\n'), { size: 9, color: MUTED, lineHeight: 13 });
    pdf.gap(2);
    pdf.text(
      'Converted at the rate captured when this invoice was issued, not at today’s rate.',
      { size: 7.5, color: FAINT },
    );
  }

  // ---- Wire / SWIFT details ----------------------------------------------
  const wire = invoice.wireRouting;
  if (wire && (wire.beneficiaryBank || wire.swiftCode || wire.accountLast4)) {
    pdf.gap(18);
    pdf.text('REMITTANCE DETAILS', { size: 8, bold: true, color: FAINT });
    pdf.gap(5);
    const rows: Array<[string, string | null]> = [
      ['Beneficiary', issuer.displayName],
      ['Beneficiary bank', wire.beneficiaryBank],
      ['SWIFT / BIC', wire.swiftCode],
      ['Correspondent bank', wire.correspondentBank],
      ['Account', wire.accountLast4 ? `ending ${wire.accountLast4}` : null],
      ['Purpose code', wire.purposeCode],
    ];
    for (const [label, value] of rows) {
      if (!value) continue;
      pdf.row([
        { text: label, width: 140, size: 9, color: MUTED },
        { text: value, width: CONTENT_WIDTH - 150, size: 9, bold: label === 'SWIFT / BIC' },
      ]);
      pdf.gap(2);
    }
    pdf.gap(4);
    pdf.text(
      'Please quote the invoice number in the wire reference so the inward remittance can be matched.',
      { size: 7.5, color: FAINT },
    );
  }

  // ---- Statutory declarations --------------------------------------------
  const declarations: string[] = [];
  if (client.isExport && invoice.taxRatePct === 0) {
    declarations.push(
      issuer.lutActive && issuer.lutReference
        ? `Supply of services meant for export — zero-rated under a Letter of Undertaking, ` +
            `LUT reference ${issuer.lutReference}` +
            (issuer.lutValidTo ? `, valid to ${dateLong(issuer.lutValidTo)}.` : '.') +
            ' No integrated tax has been charged.'
        : 'Supply of services meant for export, zero-rated. ' +
          'NOTE: no active Letter of Undertaking is on file in SoloOps — confirm LUT status before issuing.',
    );
  }
  if (invoice.fircStatus !== 'not_applicable') {
    const firc = invoice.fircStatus.replace(/_/g, ' ');
    declarations.push(
      `Inward remittance status: ${firc}${
        invoice.fircReference ? ` (reference ${invoice.fircReference})` : ''
      }.`,
    );
  }
  if (invoice.notes) declarations.push(invoice.notes);

  if (declarations.length > 0) {
    pdf.gap(18);
    pdf.rule();
    pdf.gap(10);
    for (const line of declarations) {
      pdf.text(line, { size: 8.5, color: MUTED, lineHeight: 12 });
      pdf.gap(6);
    }
  }

  // A draft must never be mistaken for a document that was actually issued.
  if (invoice.status === 'draft') {
    pdf.gap(10);
    pdf.text('DRAFT — NOT ISSUED', { size: 10, bold: true, color: DANGER });
  }

  pdf.footer(`${invoice.number}  ·  ${issuer.displayName}  ·  ${client.name}`);
  return pdf.save();
}
