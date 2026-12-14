import { Router } from 'express';
import { z } from 'zod';
import {
  ClientCreate,
  InvoiceCreate,
  InvoiceListQuery,
  InvoicePayment,
  InvoiceUpdate,
  Uuid,
  type Client,
  type Invoice,
  type InvoiceLineItem,
  type InvoiceSummary,
} from '@soloops/shared';
import { query, withTransaction } from '../db/pool.ts';
import { badRequest, conflict, notFound } from '../lib/errors.ts';
import { latestFxRate } from '../lib/fx.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';
import { renderInvoicePdf, type Issuer } from '../pdf/invoice.ts';
import { pdfFilename } from '../pdf/filename.ts';
import { storeDocument } from '../drive/store.ts';

export const invoicesRouter = Router();

const IdParam = z.object({ id: Uuid });

/** `?download=1` switches Content-Disposition from inline to attachment. */
const PdfQuery = z.object({
  download: z
    .enum(['0', '1', 'true', 'false'])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
});

type ClientRow = Omit<Client, 'defaultRate'>;
type IssuerRow = Issuer;

/**
 * Everything the invoice template needs: the invoice with its line items, the
 * full client record, and the issuing user with their statutory identifiers.
 * Shared by the PDF download and the Drive upload so the two can never render
 * from different data.
 */
async function invoicePdfInput(
  id: string,
  userId: string,
): Promise<{ invoice: Invoice; client: Client; issuer: Issuer }> {
  const { rows } = await query<Invoice>(
    `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id
      WHERE i.id = $1 AND i.user_id = $2`,
    [id, userId],
  );
  const [invoice] = await withLineItems(rows);
  if (!invoice) throw notFound('invoice');

  const { rows: clientRows } = await query<ClientRow>(
    `SELECT id, name, legal_name AS "legalName", country_code AS "countryCode",
            is_export AS "isExport", currency, email,
            address_lines AS "addressLines", tax_id AS "taxId",
            created_at AS "createdAt"
       FROM clients WHERE id = $1 AND user_id = $2`,
    [invoice.clientId, userId],
  );
  const client = clientRows[0];
  if (!client) throw notFound('client');

  const { rows: issuerRows } = await query<IssuerRow>(
    `SELECT u.display_name AS "displayName", u.email, u.country_code AS "countryCode",
            t.gstin, t.pan, COALESCE(t.lut_active, false) AS "lutActive",
            t.lut_reference AS "lutReference", t.lut_valid_to AS "lutValidTo"
       FROM users u
       LEFT JOIN tax_settings t ON t.user_id = u.id
      WHERE u.id = $1`,
    [userId],
  );
  const issuer = issuerRows[0];
  if (!issuer) throw notFound('user');

  return { invoice, client: { ...client, defaultRate: null }, issuer };
}

const SELECT = `
  i.id, i.number, i.client_id AS "clientId", i.status,
  i.billing_type AS "billingType",
  i.issued_on AS "issuedOn", i.due_on AS "dueOn", i.currency,
  i.subtotal_minor AS "subtotalMinor", i.tax_rate_pct::float AS "taxRatePct",
  i.tax_minor AS "taxMinor", i.total_minor AS "totalMinor",
  i.fx_rate_to_inr::float AS "fxRateToInr",
  i.settled_inr_minor AS "settledInrMinor",
  i.paid_on AS "paidOn", i.firc_status AS "fircStatus",
  i.firc_reference AS "fircReference", i.wire_routing AS "wireRouting",
  i.notes, i.job_id AS "jobId",
  i.created_at AS "createdAt", i.updated_at AS "updatedAt",
  jsonb_build_object(
    'id', c.id, 'name', c.name,
    'countryCode', c.country_code, 'isExport', c.is_export
  ) AS client
`;

async function withLineItems(invoices: Invoice[]): Promise<Invoice[]> {
  if (invoices.length === 0) return invoices;
  const { rows } = await query<InvoiceLineItem & { invoiceId: string }>(
    `SELECT id, invoice_id AS "invoiceId", description, quantity::float AS quantity, unit,
            unit_price_minor AS "unitPriceMinor", amount_minor AS "amountMinor",
            time_block_ids AS "timeBlockIds"
       FROM invoice_line_items
      WHERE invoice_id = ANY($1::uuid[])
      ORDER BY sort_order`,
    [invoices.map((i) => i.id)],
  );
  const byInvoice = new Map<string, InvoiceLineItem[]>();
  for (const { invoiceId, ...item } of rows) {
    const list = byInvoice.get(invoiceId) ?? [];
    list.push(item);
    byInvoice.set(invoiceId, list);
  }
  return invoices.map((i) => ({ ...i, lineItems: byInvoice.get(i.id) ?? [] }));
}

/** Derives subtotal/tax/total from the line items. Integer maths throughout. */
function totals(items: InvoiceLineItem[], taxRatePct: number) {
  const lines = items.map((item) => ({
    ...item,
    // Quantity may be fractional (2.5 hours); round the money, not the rate.
    amountMinor: item.amountMinor ?? Math.round(item.quantity * item.unitPriceMinor),
  }));
  const subtotalMinor = lines.reduce((n, l) => n + l.amountMinor, 0);
  const taxMinor = Math.round((subtotalMinor * taxRatePct) / 100);
  return { lines, subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}

/** Next invoice number for the year, e.g. INV-2026-019. */
async function nextNumber(userId: string): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  const { rows } = await query<{ number: string }>(
    `SELECT number FROM invoices
      WHERE user_id = $1 AND number LIKE $2
      ORDER BY number DESC LIMIT 1`,
    [userId, `${prefix}%`],
  );
  const last = rows[0]?.number;
  const seq = last ? Number(last.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

const SORTS = {
  issued_desc: 'i.issued_on DESC',
  due_asc: 'i.due_on ASC',
  total_desc: 'i.total_minor DESC',
} as const;

// GET /api/invoices
invoicesRouter.get(
  '/',
  validate({ query: InvoiceListQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, InvoiceListQuery);
    const where: string[] = ['i.user_id = $1'];
    const params: unknown[] = [req.userId];

    if (q.status) where.push(`i.status = $${params.push(q.status)}`);
    if (q.clientId) where.push(`i.client_id = $${params.push(q.clientId)}`);
    if (q.fircStatus) where.push(`i.firc_status = $${params.push(q.fircStatus)}`);
    if (q.from) where.push(`i.issued_on >= $${params.push(q.from)}`);
    if (q.to) where.push(`i.issued_on <= $${params.push(q.to)}`);
    if (q.q) where.push(`(i.number ILIKE $${params.push(`%${q.q}%`)} OR c.name ILIKE $${params.length})`);
    const clause = where.join(' AND ');

    const { rows } = await query<Invoice>(
      `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE ${clause} ORDER BY ${SORTS[q.sort]}
        LIMIT $${params.push(q.limit)} OFFSET $${params.push(q.offset)}`,
      params,
    );
    const { rows: count } = await query<{ total: number }>(
      `SELECT count(*)::bigint AS total FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE ${clause}`,
      params.slice(0, params.length - 2),
    );

    res.json({
      items: await withLineItems(rows),
      total: count[0]?.total ?? 0,
      limit: q.limit,
      offset: q.offset,
    });
  }),
);

/**
 * GET /api/invoices/summary
 * The horizontal metric strip: billed, collected, outstanding, FX gain.
 * Declared before /:id so "summary" is not read as an id.
 */
invoicesRouter.get(
  '/summary',
  validate({ query: z.object({ from: z.string().optional(), to: z.string().optional() }) }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, z.object({ from: z.string().optional(), to: z.string().optional() }));
    // Default window is the current Indian financial year (April to March).
    const now = new Date();
    const fyStartYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    const from = q.from ?? `${fyStartYear}-04-01`;
    const to = q.to ?? `${fyStartYear + 1}-03-31`;

    const { rows } = await query<{
      billed: number;
      collected: number;
      outstanding: number;
      overdue: number;
      overdueCount: number;
      fxGain: number;
      pendingFirc: number;
    }>(
      `SELECT
         COALESCE(sum(total_minor) FILTER (WHERE status <> 'void'), 0)::bigint AS billed,
         COALESCE(sum(settled_inr_minor), 0)::bigint                          AS collected,
         COALESCE(sum(total_minor) FILTER (
           WHERE status IN ('sent','viewed','partially_paid','overdue')), 0)::bigint AS outstanding,
         COALESCE(sum(total_minor) FILTER (
           WHERE status IN ('sent','viewed','partially_paid','overdue')
             AND due_on < CURRENT_DATE), 0)::bigint                           AS overdue,
         count(*) FILTER (
           WHERE status IN ('sent','viewed','partially_paid','overdue')
             AND due_on < CURRENT_DATE)::bigint                               AS "overdueCount",
         -- Realised FX: INR actually received minus INR expected at the
         -- rate captured when the invoice was issued.
         COALESCE(sum(
           settled_inr_minor - round(total_minor * fx_rate_to_inr)
         ) FILTER (WHERE settled_inr_minor IS NOT NULL AND fx_rate_to_inr IS NOT NULL), 0)::bigint
           AS "fxGain",
         count(*) FILTER (WHERE firc_status IN ('pending_inward','inward_received'))::bigint
           AS "pendingFirc"
       FROM invoices
      WHERE user_id = $1 AND issued_on BETWEEN $2 AND $3`,
      [req.userId, from, to],
    );

    const { rows: pipeline } = await query<{ stage: string; count: number }>(
      `SELECT status AS stage, count(*)::bigint AS count
         FROM invoices WHERE user_id = $1 AND issued_on BETWEEN $2 AND $3
        GROUP BY status`,
      [req.userId, from, to],
    );

    const r = rows[0];
    const payload: InvoiceSummary = {
      periodFrom: from,
      periodTo: to,
      totalBilledMinor: r?.billed ?? 0,
      // Mixed-currency billing is summed as issued; the UI labels it per row.
      billedCurrency: 'USD',
      collectedInrMinor: r?.collected ?? 0,
      outstandingMinor: r?.outstanding ?? 0,
      overdueMinor: r?.overdue ?? 0,
      overdueCount: r?.overdueCount ?? 0,
      realisedFxGainInrMinor: r?.fxGain ?? 0,
      pendingFircCount: r?.pendingFirc ?? 0,
      pipeline,
    };
    res.json(payload);
  }),
);

/** GET /api/invoices/fx - rate behind the header dual-currency pill. */
invoicesRouter.get(
  '/fx',
  validate({
    query: z.object({
      base: z.string().length(3).default('USD'),
      quote: z.string().length(3).default('INR'),
    }),
  }),
  asyncRoute(async (req, res) => {
    const q = queryOf(
      req,
      z.object({
        base: z.string().length(3).default('USD'),
        quote: z.string().length(3).default('INR'),
      }),
    );
    res.json(await latestFxRate(q.base, q.quote));
  }),
);

// GET /api/invoices/clients
invoicesRouter.get(
  '/clients',
  asyncRoute(async (req, res) => {
    const { rows } = await query(
      `SELECT id, name, legal_name AS "legalName", country_code AS "countryCode",
              is_export AS "isExport", currency, email,
              address_lines AS "addressLines", tax_id AS "taxId",
              created_at AS "createdAt"
         FROM clients WHERE user_id = $1 ORDER BY name`,
      [req.userId],
    );
    res.json({ items: rows, total: rows.length, limit: rows.length, offset: 0 });
  }),
);

// POST /api/invoices/clients
invoicesRouter.post(
  '/clients',
  validate({ body: ClientCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, ClientCreate);
    const { rows } = await query(
      `INSERT INTO clients (user_id, name, legal_name, country_code, is_export, currency,
                            email, address_lines, tax_id,
                            default_rate_minor, default_rate_currency)
       VALUES ($1,$2,$3,$4,COALESCE($5,TRUE),$6,$7,COALESCE($8::text[],'{}'),$9,$10,$11)
       RETURNING id, name, legal_name AS "legalName", country_code AS "countryCode",
                 is_export AS "isExport", currency, email,
                 address_lines AS "addressLines", tax_id AS "taxId",
                 created_at AS "createdAt"`,
      [
        req.userId,
        b.name,
        b.legalName ?? null,
        b.countryCode,
        b.isExport ?? null,
        b.currency,
        b.email ?? null,
        b.addressLines ?? null,
        b.taxId ?? null,
        b.defaultRate?.minor ?? null,
        b.defaultRate?.currency ?? null,
      ],
    );
    res.status(201).json(rows[0]);
  }),
);

// GET /api/invoices/:id
invoicesRouter.get(
  '/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query<Invoice>(
      `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id
        WHERE i.id = $1 AND i.user_id = $2`,
      [id, req.userId],
    );
    if (rows.length === 0) throw notFound('invoice');
    const [invoice] = await withLineItems(rows);
    res.json(invoice);
  }),
);

/**
 * GET /api/invoices/:id/pdf
 *
 * Renders the invoice as a PDF. The statutory content is driven entirely by
 * stored data: the zero-rated export declaration prints from the user's LUT
 * record, and the INR block prints from the rate pinned at issue, so
 * reprinting a settled invoice a year later reproduces the original figures
 * rather than re-converting at today's rate.
 */
invoicesRouter.get(
  '/:id/pdf',
  validate({ params: IdParam, query: PdfQuery }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { download } = queryOf(req, PdfQuery);
    const { invoice, client, issuer } = await invoicePdfInput(id, req.userId);
    const pdf = await renderInvoicePdf({ invoice, client, issuer });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdf.length));
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${pdfFilename(invoice.number)}"`,
    );
    // A draft can change on the next request; a settled invoice should not be
    // re-rendered on every view, but it is still per-user data.
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.end(pdf);
  }),
);

/**
 * POST /api/invoices/:id/drive
 *
 * Render the invoice and file it under SoloOps/02_Invoices, returning the
 * document record with its Drive id and webViewLink.
 *
 * A POST rather than a GET because it writes to Drive and to Postgres.
 * Re-posting updates the same Drive file in place, so a link already sent to
 * a client keeps resolving to the current document.
 */
invoicesRouter.post(
  '/:id/drive',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { invoice, client, issuer } = await invoicePdfInput(id, req.userId);
    const pdf = await renderInvoicePdf({ invoice, client, issuer });
    const doc = await storeDocument({
      userId: req.userId,
      kind: 'invoice',
      filename: pdfFilename(invoice.number),
      mimeType: 'application/pdf',
      content: pdf,
      invoiceId: invoice.id,
    });
    res.status(201).json(doc);
  }),
);

/**
 * POST /api/invoices
 *
 * Line items may be supplied directly or generated from tracked billable time
 * via `fromTimeBlockIds`, in which case those blocks are stamped with the
 * invoice id so the same hours cannot be billed twice.
 */
invoicesRouter.post(
  '/',
  validate({ body: InvoiceCreate }),
  asyncRoute(async (req, res) => {
    const b = body(req, InvoiceCreate);

    const created = await withTransaction(async (client) => {
      const { rows: clientRows } = await client.query<{ currency: string; isExport: boolean }>(
        'SELECT currency, is_export AS "isExport" FROM clients WHERE id = $1 AND user_id = $2',
        [b.clientId, req.userId],
      );
      const clientRow = clientRows[0];
      if (!clientRow) throw badRequest('clientId does not reference one of your clients');

      let items: InvoiceLineItem[] = b.lineItems ?? [];

      if (b.fromTimeBlockIds?.length) {
        // Lock the blocks so two concurrent invoices cannot claim the same time.
        const { rows: blocks } = await client.query<{
          id: string;
          title: string;
          minutes: number;
          invoiced: string | null;
        }>(
          `SELECT id, title,
                  EXTRACT(EPOCH FROM (ends_at - starts_at))::int / 60 AS minutes,
                  invoiced_on_invoice_id AS invoiced
             FROM time_blocks
            WHERE id = ANY($1::uuid[]) AND user_id = $2 AND billable = TRUE
            FOR UPDATE`,
          [b.fromTimeBlockIds, req.userId],
        );
        if (blocks.length !== b.fromTimeBlockIds.length) {
          throw badRequest('some time blocks were not found, or are not marked billable');
        }
        const alreadyBilled = blocks.filter((x) => x.invoiced !== null);
        if (alreadyBilled.length > 0) {
          throw conflict(
            `already invoiced: ${alreadyBilled.map((x) => x.title).join(', ')}`,
          );
        }

        const { rows: rateRows } = await client.query<{ rate: number | null }>(
          'SELECT default_rate_minor AS rate FROM clients WHERE id = $1',
          [b.clientId],
        );
        const hourlyMinor = rateRows[0]?.rate;
        if (!hourlyMinor) {
          throw badRequest('client has no default rate; pass lineItems explicitly');
        }

        // One line per block title, hours summed.
        const grouped = new Map<string, { minutes: number; ids: string[] }>();
        for (const blk of blocks) {
          const g = grouped.get(blk.title) ?? { minutes: 0, ids: [] };
          g.minutes += blk.minutes;
          g.ids.push(blk.id);
          grouped.set(blk.title, g);
        }
        items = [...grouped].map(([description, g]) => ({
          description,
          quantity: Math.round((g.minutes / 60) * 100) / 100,
          unit: 'hour' as const,
          unitPriceMinor: hourlyMinor,
          timeBlockIds: g.ids,
        }));
      }

      if (items.length === 0) throw badRequest('provide lineItems or fromTimeBlockIds');

      const taxRatePct = b.taxRatePct ?? 0;
      if (clientRow.isExport && taxRatePct > 0) {
        throw badRequest(
          'export clients are zero-rated under an LUT; taxRatePct must be 0 ' +
            '(clear is_export on the client if GST actually applies)',
        );
      }

      const { lines, subtotalMinor, taxMinor, totalMinor } = totals(items, taxRatePct);
      const currency = b.currency ?? clientRow.currency;
      const number = b.number ?? (await nextNumber(req.userId));
      // Pin the rate at issue so realised FX gain is measurable later.
      const fxRate = b.fxRateToInr ?? (currency === 'INR' ? 1 : (await latestFxRate(currency, 'INR')).rate);

      const { rows: inserted } = await client.query<{ id: string }>(
        `INSERT INTO invoices
           (user_id, number, client_id, status, billing_type, issued_on, due_on, currency,
            subtotal_minor, tax_rate_pct, tax_minor, total_minor,
            fx_rate_to_inr, settled_inr_minor, paid_on, firc_status,
            firc_reference, wire_routing, notes, job_id)
         VALUES ($1,$2,$3,COALESCE($4::invoice_status,'draft'),
                 COALESCE($5::billing_type,'hourly'),
                 $6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
                 COALESCE($16::firc_status,
                          CASE WHEN $17 THEN 'pending_inward'::firc_status
                               ELSE 'not_applicable'::firc_status END),
                 $18,$19,$20,$21)
         RETURNING id`,
        [
          req.userId, // 1
          number, // 2
          b.clientId, // 3
          b.status ?? null, // 4
          b.billingType ?? null, // 5
          b.issuedOn, // 6
          b.dueOn, // 7
          currency, // 8
          subtotalMinor, // 9
          taxRatePct, // 10
          taxMinor, // 11
          totalMinor, // 12
          fxRate, // 13
          b.settledInrMinor ?? null, // 14
          b.paidOn ?? null, // 15
          b.fircStatus ?? null, // 16
          clientRow.isExport, // 17 - only feeds the CASE above
          b.fircReference ?? null, // 18
          b.wireRouting ? JSON.stringify(b.wireRouting) : null, // 19
          b.notes ?? null, // 20
          b.jobId ?? null, // 21
        ],
      );
      const invoiceId = inserted[0]?.id;
      if (!invoiceId) throw new Error('invoice insert returned no id');

      for (const [index, line] of lines.entries()) {
        await client.query(
          `INSERT INTO invoice_line_items
             (invoice_id, description, quantity, unit, unit_price_minor,
              amount_minor, time_block_ids, sort_order)
           VALUES ($1,$2,$3,$4::invoice_unit,$5,$6,COALESCE($7::uuid[],'{}'),$8)`,
          [
            invoiceId,
            line.description,
            line.quantity,
            line.unit,
            line.unitPriceMinor,
            line.amountMinor,
            line.timeBlockIds ?? null,
            index,
          ],
        );
      }

      if (b.fromTimeBlockIds?.length) {
        await client.query(
          'UPDATE time_blocks SET invoiced_on_invoice_id = $1 WHERE id = ANY($2::uuid[])',
          [invoiceId, b.fromTimeBlockIds],
        );
      }

      return invoiceId;
    });

    const { rows } = await query<Invoice>(
      `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = $1`,
      [created],
    );
    const [invoice] = await withLineItems(rows);
    res.status(201).json(invoice);
  }),
);

// PATCH /api/invoices/:id
invoicesRouter.patch(
  '/:id',
  validate({ params: IdParam, body: InvoiceUpdate }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, InvoiceUpdate) as Record<string, unknown>;

    const columns: Record<string, string> = {
      number: 'number',
      status: 'status',
      billingType: 'billing_type',
      issuedOn: 'issued_on',
      dueOn: 'due_on',
      currency: 'currency',
      taxRatePct: 'tax_rate_pct',
      fxRateToInr: 'fx_rate_to_inr',
      settledInrMinor: 'settled_inr_minor',
      paidOn: 'paid_on',
      fircStatus: 'firc_status',
      fircReference: 'firc_reference',
      notes: 'notes',
      jobId: 'job_id',
    };
    const sets: string[] = [];
    const params: unknown[] = [id, req.userId];
    for (const [field, column] of Object.entries(columns)) {
      if (field in b) sets.push(`${column} = $${params.push(b[field] ?? null)}`);
    }
    if ('wireRouting' in b) {
      sets.push(`wire_routing = $${params.push(b.wireRouting ? JSON.stringify(b.wireRouting) : null)}`);
    }
    if (sets.length === 0) throw badRequest('no fields to update');

    const { rowCount } = await query(
      `UPDATE invoices SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2`,
      params,
    );
    if (!rowCount) throw notFound('invoice');

    const { rows } = await query<Invoice>(
      `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = $1`,
      [id],
    );
    const [invoice] = await withLineItems(rows);
    res.json(invoice);
  }),
);

/**
 * POST /api/invoices/:id/payment
 * Records what actually settled in INR. This is the figure /api/tax trusts for
 * gross receipts, so the realised FX gain is derived here rather than guessed.
 */
invoicesRouter.post(
  '/:id/payment',
  validate({ params: IdParam, body: InvoicePayment }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const b = body(req, InvoicePayment);

    await withTransaction(async (client) => {
      const { rows } = await client.query<{ totalMinor: number }>(
        'SELECT total_minor AS "totalMinor" FROM invoices WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, req.userId],
      );
      if (rows.length === 0) throw notFound('invoice');

      await client.query(
        `INSERT INTO invoice_payments
           (user_id, invoice_id, paid_on, settled_inr_minor, fx_rate_to_inr, note)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [req.userId, id, b.paidOn, b.settledInrMinor, b.fxRateToInr ?? null, b.note ?? null],
      );

      // Sum all payments: a part-payment leaves the invoice partially_paid.
      await client.query(
        `UPDATE invoices i
            SET settled_inr_minor = p.total,
                paid_on = $3,
                status = CASE
                  WHEN p.total >= round(i.total_minor * COALESCE(i.fx_rate_to_inr, 1))
                    THEN 'paid'::invoice_status
                  ELSE 'partially_paid'::invoice_status END,
                firc_status = COALESCE($4::firc_status, i.firc_status),
                firc_reference = COALESCE($5, i.firc_reference)
           FROM (SELECT sum(settled_inr_minor)::bigint AS total
                   FROM invoice_payments WHERE invoice_id = $1) p
          WHERE i.id = $1 AND i.user_id = $2`,
        [id, req.userId, b.paidOn, b.fircStatus ?? null, b.fircReference ?? null],
      );
    });

    const { rows } = await query<Invoice>(
      `SELECT ${SELECT} FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.id = $1`,
      [id],
    );
    const [invoice] = await withLineItems(rows);
    res.json(invoice);
  }),
);

// DELETE /api/invoices/:id - only a draft may be deleted; others are voided.
invoicesRouter.delete(
  '/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query<{ status: string }>(
      'SELECT status FROM invoices WHERE id = $1 AND user_id = $2',
      [id, req.userId],
    );
    const invoice = rows[0];
    if (!invoice) throw notFound('invoice');
    if (invoice.status !== 'draft') {
      throw conflict(`cannot delete a ${invoice.status} invoice; set status to "void" instead`);
    }
    await query('DELETE FROM invoices WHERE id = $1 AND user_id = $2', [id, req.userId]);
    res.status(204).end();
  }),
);
