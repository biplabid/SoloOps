/**
 * Tests for the PDF rendering layer.
 *
 * Two classes of failure are worth guarding against here. The first is a
 * crash: the standard PDF fonts cannot encode the rupee sign or any
 * non-Latin script, so an unsanitised client name would turn a document
 * request into a 500. The second is silent wrongness: money grouped in the
 * wrong convention, or a tailoring that renders a bullet nobody approved.
 *
 *   npm test --workspace @soloops/api
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Client, CvBlock, Invoice } from '@soloops/shared';
import { PDFDocument } from 'pdf-lib';
import { Pdf, dateLong, money, sanitize } from './layout.ts';
import { extractText } from './extract-text.ts';
import { pdfFilename } from './filename.ts';
import { renderInvoicePdf, type Issuer } from './invoice.ts';
import { renderCvPdf } from './cv.ts';

const PDF_MAGIC = '%PDF-';

/**
 * Extracted text carries one entry per drawn string, so a wrapped sentence
 * arrives split across lines. Flatten whitespace before asserting on prose.
 */
const prose = (buf: Buffer): string => extractText(buf).replace(/\s+/g, ' ');

// --- sanitize -------------------------------------------------------------

test('sanitize maps the rupee sign to its ISO code rather than dropping it', () => {
  assert.equal(sanitize('₹ 1,200'), 'INR 1,200');
});

test('sanitize keeps cp1252 punctuation and accents intact', () => {
  assert.equal(sanitize('Zoë — it’s 50–60%'), 'Zoë — it’s 50–60%');
});

test('sanitize strips accents it cannot encode down to the base letter', () => {
  // U+0101 (a with macron) is not in cp1252; its base letter is.
  assert.equal(sanitize('Māori'), 'Maori');
});

test('sanitize replaces unencodable scripts with ? so loss is visible', () => {
  const out = sanitize('दिल्ली Ltd');
  assert.ok(out.includes('?'), 'expected visible replacement');
  assert.ok(out.endsWith(' Ltd'));
  assert.ok(!/[ऀ-ॿ]/.test(out), 'no Devanagari should survive');
});

test('sanitize turns a non-breaking space into a breakable one', () => {
  assert.equal(sanitize('Acme Corp'), 'Acme Corp');
});

test('every sanitized string is drawable by the standard fonts', async () => {
  const pdf = await Pdf.create({ title: 'encoding' });
  const hostile = 'Pay ₹500 — दि 🚀 café ā';
  // The real assertion is that this does not throw.
  pdf.text(hostile);
  assert.ok((await pdf.save()).length > 0);
});

// --- money ----------------------------------------------------------------

test('money groups INR in the Indian convention', () => {
  assert.equal(money(12345678, 'INR'), 'INR 1,23,456.78');
});

test('money groups other currencies in thousands', () => {
  assert.equal(money(640000, 'USD'), 'USD 6,400.00');
});

test('money always shows two decimals and never a float artefact', () => {
  assert.equal(money(1, 'USD'), 'USD 0.01');
  assert.equal(money(0, 'INR'), 'INR 0.00');
  assert.equal(money(100000, 'EUR'), 'EUR 1,000.00');
});

test('money output contains no unencodable characters', () => {
  assert.equal(sanitize(money(12345678, 'INR')), money(12345678, 'INR'));
});

// --- dates ----------------------------------------------------------------

test('dateLong formats a date without shifting it across a timezone', () => {
  // The bug this guards: parsing as a Date in a +0530 zone can roll the day.
  assert.equal(dateLong('2026-04-01'), '01 Apr 2026');
  assert.equal(dateLong('2026-12-31'), '31 Dec 2026');
});

// --- wrapping -------------------------------------------------------------

test('wrap respects the measure', async () => {
  const pdf = await Pdf.create({ title: 'wrap' });
  const lines = pdf.wrap('the quick brown fox jumps over the lazy dog', 80, 10);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(pdf.widthOf(line, 10) <= 80, `overflow: ${line}`);
});

test('wrap splits a word that is longer than the measure', async () => {
  const pdf = await Pdf.create({ title: 'wrap' });
  const lines = pdf.wrap('https://example.com/a/very/long/path/that/never/breaks', 60, 10);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(pdf.widthOf(line, 10) <= 60, `overflow: ${line}`);
});

test('wrap preserves explicit paragraph breaks', async () => {
  const pdf = await Pdf.create({ title: 'wrap' });
  assert.deepEqual(pdf.wrap('one\ntwo', 200, 10), ['one', 'two']);
});

// --- filename -------------------------------------------------------------

test('pdfFilename strips characters that would break the header', () => {
  assert.equal(pdfFilename('INV "2026"\r\n; drop'), 'INV-2026-drop.pdf');
});

test('pdfFilename joins parts and never returns a bare extension', () => {
  assert.equal(pdfFilename('Asha Rao', 'CV', 'Acme Inc'), 'Asha-Rao-CV-Acme-Inc.pdf');
  assert.equal(pdfFilename('', null, undefined), 'document.pdf');
  assert.equal(pdfFilename('दि'), 'document.pdf');
});

// --- invoice --------------------------------------------------------------

const client = (over: Partial<Client> = {}): Client => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  name: 'Northwind Analytics',
  legalName: 'Northwind Analytics LLC',
  countryCode: 'US',
  isExport: true,
  currency: 'USD',
  email: 'ap@northwind.example',
  addressLines: ['1 Harbor Street', 'Boston, MA 02110'],
  taxId: 'EIN 00-0000000',
  defaultRate: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const issuer = (over: Partial<Issuer> = {}): Issuer => ({
  displayName: 'Asha Rao',
  email: 'asha@example.com',
  countryCode: 'IN',
  gstin: '29ABCDE1234F1Z5',
  pan: 'ABCDE1234F',
  lutActive: true,
  lutReference: 'LUT/2026/0042',
  lutValidTo: '2027-03-31',
  ...over,
});

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  number: 'INV-2026-019',
  clientId: '00000000-0000-4000-8000-0000000000c1',
  status: 'sent',
  billingType: 'hourly',
  issuedOn: '2026-11-01',
  dueOn: '2026-11-15',
  currency: 'USD',
  lineItems: [
    {
      description: 'Platform architecture review',
      quantity: 32,
      unit: 'hour',
      unitPriceMinor: 12000,
      amountMinor: 384000,
      timeBlockIds: [],
    },
  ],
  subtotalMinor: 384000,
  taxRatePct: 0,
  taxMinor: 0,
  totalMinor: 384000,
  fxRateToInr: 88.4312,
  settledInrMinor: null,
  fxGainInrMinor: null,
  paidOn: null,
  fircStatus: 'pending_inward',
  fircReference: null,
  wireRouting: {
    beneficiaryBank: 'HDFC Bank, Bengaluru',
    swiftCode: 'HDFCINBB',
    correspondentBank: 'Citibank N.A., New York',
    accountLast4: '4417',
    purposeCode: 'P0802',
  },
  notes: null,
  jobId: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

test('two renders of the same invoice are byte-identical', async () => {
  // Without a fixed date pdf-lib stamps CreationDate/ModDate with the current
  // time, so every render differs and the Drive layer's content-hash check
  // can never skip an upload. This caught exactly that.
  const input = { invoice: invoice(), client: client(), issuer: issuer() };
  const a = await renderInvoicePdf(input);
  await new Promise((r) => setTimeout(r, 1100));
  const b = await renderInvoicePdf(input);
  assert.equal(a.toString('base64'), b.toString('base64'), 'renders must be reproducible');
});

test('a changed invoice produces different bytes', async () => {
  const a = await renderInvoicePdf({ invoice: invoice(), client: client(), issuer: issuer() });
  const b = await renderInvoicePdf({
    invoice: invoice({ totalMinor: 999999, updatedAt: '2026-11-02T00:00:00.000Z' }),
    client: client(),
    issuer: issuer(),
  });
  assert.notEqual(a.toString('base64'), b.toString('base64'));
});

test('renderInvoicePdf produces a valid PDF', async () => {
  const buf = await renderInvoicePdf({ invoice: invoice(), client: client(), issuer: issuer() });
  assert.equal(buf.subarray(0, 5).toString('latin1'), PDF_MAGIC);
  assert.ok(buf.length > 1000, `suspiciously small: ${buf.length} bytes`);
});

test('the invoice actually draws the fields that make it an invoice', async () => {
  const text = extractText(
    await renderInvoicePdf({ invoice: invoice(), client: client(), issuer: issuer() }),
  );
  // Identity and parties
  assert.match(text, /INVOICE/);
  assert.match(text, /INV-2026-019/);
  assert.match(text, /Northwind Analytics LLC/);
  assert.match(text, /Asha Rao/);
  assert.match(text, /29ABCDE1234F1Z5/, 'GSTIN missing');
  // Money, in the invoice currency
  assert.match(text, /USD 3,840\.00/, 'total missing or mis-grouped');
  assert.match(text, /USD 120\.00/, 'unit rate missing');
  // Remittance
  assert.match(text, /SWIFT/);
  assert.match(text, /HDFCINBB/);
  assert.match(text, /P0802/, 'purpose code missing');
  assert.match(text, /4417/, 'account last4 missing');
  // Footer
  assert.match(text, /Page 1 of 1/);
});

test('the INR block prints the pinned rate and the converted total', async () => {
  const text = extractText(
    await renderInvoicePdf({ invoice: invoice(), client: client(), issuer: issuer() }),
  );
  assert.match(text, /88\.4312/, 'pinned FX rate missing');
  // 384000 minor USD * 88.4312 = 33,957,580.8 -> 33957581 minor INR
  assert.match(text, /INR 3,39,575\.81/, 'INR equivalent missing or mis-grouped');
});

test('the zero-rated export declaration quotes the LUT reference', async () => {
  const text = prose(
    await renderInvoicePdf({
      invoice: invoice(),
      client: client({ isExport: true }),
      issuer: issuer({ lutActive: true, lutReference: 'LUT/2026/0042' }),
    }),
  );
  assert.match(text, /zero-rated/);
  assert.match(text, /LUT\/2026\/0042/);
  assert.match(text, /No integrated tax has been charged/);
});

test('a draft invoice is stamped so it cannot pass for an issued one', async () => {
  const draft = extractText(
    await renderInvoicePdf({
      invoice: invoice({ status: 'draft' }),
      client: client(),
      issuer: issuer(),
    }),
  );
  assert.match(draft, /DRAFT/);
  const sent = extractText(
    await renderInvoicePdf({ invoice: invoice({ status: 'sent' }), client: client(), issuer: issuer() }),
  );
  assert.doesNotMatch(sent, /DRAFT/);
});

test('renderInvoicePdf survives a client whose name needs sanitising', async () => {
  const buf = await renderInvoicePdf({
    invoice: invoice({
      lineItems: [
        {
          description: 'Consulting ₹ rate — 🚀 sprint',
          quantity: 1,
          unit: 'item',
          unitPriceMinor: 5000,
          amountMinor: 5000,
          timeBlockIds: [],
        },
      ],
    }),
    client: client({ name: 'दिल्ली Partners', addressLines: ['₹ Road'] }),
    issuer: issuer({ displayName: 'Asha Rāo' }),
  });
  assert.equal(buf.subarray(0, 5).toString('latin1'), PDF_MAGIC);
});

test('renderInvoicePdf paginates rather than clipping a long invoice', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({
    description: `Line item ${i + 1} with a description long enough to wrap across more than a single rendered line`,
    quantity: 2,
    unit: 'hour' as const,
    unitPriceMinor: 12000,
    amountMinor: 24000,
    timeBlockIds: [],
  }));
  const buf = await renderInvoicePdf({
    invoice: invoice({ lineItems: many }),
    client: client(),
    issuer: issuer(),
  });
  // Load it back: this both counts pages reliably and proves the output parses.
  const pageCount = (await PDFDocument.load(buf)).getPageCount();
  assert.ok(pageCount > 1, `expected multiple pages, got ${pageCount}`);
});

test('an export invoice without an LUT on file is flagged, not silently blessed', async () => {
  const text = prose(
    await renderInvoicePdf({
      invoice: invoice(),
      client: client({ isExport: true }),
      issuer: issuer({ lutActive: false, lutReference: null }),
    }),
  );
  // Printing a bare "zero-rated" claim with no LUT behind it would be the
  // dangerous outcome: it reads as a compliance assertion nobody verified.
  assert.match(text, /no active Letter of Undertaking/i);
  assert.match(text, /confirm LUT status before issuing/i);
});

test('renderInvoicePdf handles a settled invoice with a realised FX loss', async () => {
  const buf = await renderInvoicePdf({
    invoice: invoice({
      status: 'paid',
      paidOn: '2026-11-20',
      settledInrMinor: 3350000,
      fxGainInrMinor: -46558,
      fircStatus: 'firc_issued',
      fircReference: 'FIRC/2026/881',
    }),
    client: client(),
    issuer: issuer(),
  });
  assert.equal(buf.subarray(0, 5).toString('latin1'), PDF_MAGIC);
});

test('renderInvoicePdf omits the INR block for an INR invoice', async () => {
  const inr = await renderInvoicePdf({
    invoice: invoice({ currency: 'INR', fxRateToInr: 1 }),
    client: client({ isExport: false, currency: 'INR', countryCode: 'IN' }),
    issuer: issuer(),
  });
  const usd = await renderInvoicePdf({ invoice: invoice(), client: client(), issuer: issuer() });
  assert.ok(inr.length < usd.length, 'INR invoice should not carry a conversion block');
});

// --- CV -------------------------------------------------------------------

const cvBlock = (over: Partial<CvBlock> = {}): CvBlock => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  kind: 'experience',
  title: 'Principal Consultant',
  organisation: 'Independent',
  startDate: '2023-01-01',
  endDate: null,
  bullets: ['Cut deployment lead time from two weeks to a day.'],
  skills: ['Terraform', 'PostgreSQL'],
  enabled: true,
  sortOrder: 0,
  ...over,
});

test('renderCvPdf produces a valid PDF', async () => {
  const buf = await renderCvPdf({
    name: 'Asha Rao',
    headline: 'Platform consultant',
    summary: 'Fifteen years building delivery platforms for regulated businesses.',
    email: 'asha@example.com',
    phone: '+91 00000 00000',
    links: [{ label: 'GitHub', url: 'https://github.com/example' }],
    blocks: [cvBlock()],
    tailoredFor: { company: 'Northwind', role: 'Staff Engineer' },
    atsScore: 88,
  });
  assert.equal(buf.subarray(0, 5).toString('latin1'), PDF_MAGIC);
});

test('renderCvPdf renders only the blocks it is handed, and nothing more', async () => {
  const text = extractText(
    await renderCvPdf({
      name: 'Asha Rao',
      headline: 'Platform consultant',
      summary: 'Fifteen years of delivery platforms.',
      email: null,
      phone: null,
      links: [],
      blocks: [cvBlock({ title: 'Principal Consultant', bullets: ['Approved bullet.'] })],
      tailoredFor: { company: 'Northwind', role: 'Staff Engineer' },
      atsScore: 88,
    }),
  );
  assert.match(text, /Principal Consultant/);
  assert.match(text, /Approved bullet\./);
  assert.match(text, /Tailored for Staff Engineer at Northwind/);
  assert.match(text, /ATS 88/);
  // The structural no-invention guarantee: a block that was not passed in
  // cannot appear, whatever the tailoring step produced.
  assert.doesNotMatch(text, /Engineer at Acme|Omitted Employer/);
});

test('renderCvPdf uses the tailored bullets it is given, not the originals', async () => {
  const text = extractText(
    await renderCvPdf({
      name: 'Asha Rao',
      headline: '',
      summary: '',
      email: null,
      phone: null,
      links: [],
      blocks: [cvBlock({ bullets: ['Tailored phrasing for this role.'] })],
      tailoredFor: null,
      atsScore: null,
    }),
  );
  assert.match(text, /Tailored phrasing for this role\./);
  assert.doesNotMatch(text, /Cut deployment lead time/);
});

test('renderCvPdf handles a block with no dates and no organisation', async () => {
  const buf = await renderCvPdf({
    name: 'Asha Rao',
    headline: '',
    summary: '',
    email: null,
    phone: null,
    links: [],
    blocks: [
      cvBlock({ kind: 'skill_group', title: 'Cloud', organisation: null, startDate: null, bullets: [] }),
    ],
    tailoredFor: null,
    atsScore: null,
  });
  assert.equal(buf.subarray(0, 5).toString('latin1'), PDF_MAGIC);
});

test('renderCvPdf paginates a long CV', async () => {
  const blocks = Array.from({ length: 24 }, (_, i) =>
    cvBlock({
      id: `00000000-0000-4000-8000-0000000${String(i).padStart(5, '0')}`,
      title: `Engagement ${i + 1}`,
      bullets: [
        'Led a multi-team migration with measurable throughput gains across the delivery org.',
        'Rebuilt the release pipeline, cutting mean time to recovery substantially.',
      ],
    }),
  );
  const buf = await renderCvPdf({
    name: 'Asha Rao',
    headline: 'Platform consultant',
    summary: 'Summary.',
    email: null,
    phone: null,
    links: [],
    blocks,
    tailoredFor: null,
    atsScore: null,
  });
  const pageCount = (await PDFDocument.load(buf)).getPageCount();
  assert.ok(pageCount > 1, `expected multiple pages, got ${pageCount}`);
});
