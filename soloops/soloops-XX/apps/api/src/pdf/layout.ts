import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage, RGB } from 'pdf-lib';

/**
 * The shared PDF rendering layer.
 *
 * pdf-lib was chosen over pdfkit and @react-pdf/renderer for one reason that
 * matters here: it reads nothing from disk at runtime. pdfkit renders fine
 * from source but dies inside the esbuild bundle with `ENOENT: data.trie`
 * (fontkit's Unicode tables, resolved relative to the bundle), and
 * @react-pdf/renderer carries a WebAssembly layout engine with the same class
 * of problem. This project has already lost a server to a bundled dependency
 * reaching for a file that was not there, so the rendering layer is pure
 * computation: no fs, no wasm, no worker threads.
 *
 * The cost of that choice is that pdf-lib has no text layout. Everything
 * below -- measurement, wrapping, flow, page breaks, columns -- is this
 * module, which is also why both templates can share it.
 */

/** A4 portrait, in PostScript points. */
export const PAGE = { width: 595.28, height: 841.89 } as const;
export const MARGIN = 48;
export const CONTENT_WIDTH = PAGE.width - MARGIN * 2;
/** Reserved at the bottom of every page for the footer rule and page number. */
const FOOTER_RESERVE = 54;

/** Mirrors packages/tokens, so a PDF and the screen that produced it agree. */
export const INK = rgb(0.059, 0.09, 0.165);
export const MUTED = rgb(0.392, 0.447, 0.525);
export const FAINT = rgb(0.58, 0.64, 0.72);
export const RULE = rgb(0.886, 0.91, 0.941);
export const ACCENT = rgb(0.31, 0.275, 0.898);
export const SUCCESS = rgb(0.063, 0.725, 0.506);
export const DANGER = rgb(0.957, 0.263, 0.369);

/**
 * The 14 standard PDF fonts are WinAnsi (cp1252) encoded, and pdf-lib throws
 * on any character outside it. A client named in Devanagari, a stray emoji in
 * a line-item description, or the rupee sign would otherwise turn a document
 * request into a 500. Currency is always written as an ISO code rather than a
 * symbol -- correct practice on cross-border invoices anyway, and it sidesteps
 * the fact that U+20B9 is unencodable without embedding a font file, which is
 * the dependency-reaching-for-disk problem we are avoiding.
 */
const CP1252_HIGH =
  '€‚ƒ„…†‡ˆ‰Š‹ŒŽ' +
  '‘’“”•–—˜™š›œžŸ';
const ENCODABLE = new Set<string>();
for (let c = 0x20; c <= 0x7e; c++) ENCODABLE.add(String.fromCharCode(c));
for (let c = 0xa0; c <= 0xff; c++) ENCODABLE.add(String.fromCharCode(c));
for (const ch of CP1252_HIGH) ENCODABLE.add(ch);

const SUBSTITUTIONS: Record<string, string> = {
  '₹': 'INR', // rupee sign
  '₨': 'Rs.',
  '−': '-', // minus sign
  ' ': ' ', // nbsp -> plain space, so wrapping can break there
  ' ': ' ',
  ' ': ' ',
  '‑': '-', // non-breaking hyphen
  '′': "'",
  '″': '"',
  '⟶': '->',
  '→': '->',
};

/**
 * Make a string safe to draw. Unknown characters become '?' rather than
 * being dropped, so a mangled name is visible as mangled instead of silently
 * changing meaning.
 */
export function sanitize(input: string): string {
  let out = '';
  for (const ch of input.normalize('NFC')) {
    if (ch === '\n' || ch === '\t') {
      out += ch === '\t' ? '    ' : '\n';
    } else if (SUBSTITUTIONS[ch]) {
      // Checked before ENCODABLE on purpose: a few of these (the non-breaking
      // space especially) are perfectly encodable but still want replacing,
      // because wrapping cannot break on them and a line would overflow.
      out += SUBSTITUTIONS[ch];
    } else if (ENCODABLE.has(ch)) {
      out += ch;
    } else {
      // Try to strip accents into their base letter before giving up.
      const stripped = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      out += stripped.length === 1 && ENCODABLE.has(stripped) ? stripped : '?';
    }
  }
  return out;
}

/** Integer minor units -> a WinAnsi-safe display string, e.g. "INR 1,23,456.00". */
export function money(minor: number, currency: string): string {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const major = minor / 100;
  const body = new Intl.NumberFormat(locale, {
    style: 'decimal',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(major);
  return `${currency} ${sanitize(body)}`;
}

/** 2026-04-07 -> "07 Apr 2026". Date-only, so no timezone shifting. */
export function dateLong(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return sanitize(iso);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${m[3]} ${months[Number(m[2]) - 1]} ${m[1]}`;
}

export interface TextOpts {
  x?: number;
  size?: number;
  bold?: boolean;
  color?: RGB;
  width?: number;
  align?: 'left' | 'right' | 'center';
  lineHeight?: number;
  /** Truncate with an ellipsis after this many lines. */
  maxLines?: number;
}

export interface Cell {
  text: string;
  width: number;
  align?: 'left' | 'right';
  bold?: boolean;
  size?: number;
  color?: RGB;
}

export class Pdf {
  private doc!: PDFDocument;
  private page!: PDFPage;
  private regular!: PDFFont;
  private bold!: PDFFont;
  private pages: PDFPage[] = [];
  /** Baseline cursor, measured from the bottom of the page like PDF space. */
  private y = 0;

  static async create(meta: {
    title: string;
    author?: string;
    subject?: string;
    /**
     * Timestamp written into the document metadata.
     *
     * Passing one makes the render deterministic: pdf-lib otherwise stamps
     * CreationDate and ModDate with the current time, so two renders of the
     * same invoice produce different bytes. That defeats the content-hash
     * check in the Drive layer, which then re-uploads an unchanged document
     * on every request. Callers pass the record's own updated-at, so the
     * bytes change when the data changes and not otherwise.
     */
    date?: Date;
  }): Promise<Pdf> {
    const p = new Pdf();
    p.doc = await PDFDocument.create();
    p.regular = await p.doc.embedFont(StandardFonts.Helvetica);
    p.bold = await p.doc.embedFont(StandardFonts.HelveticaBold);
    p.doc.setTitle(sanitize(meta.title));
    p.doc.setProducer('SoloOps');
    p.doc.setCreator('SoloOps');
    if (meta.date) {
      p.doc.setCreationDate(meta.date);
      p.doc.setModificationDate(meta.date);
    }
    if (meta.author) p.doc.setAuthor(sanitize(meta.author));
    if (meta.subject) p.doc.setSubject(sanitize(meta.subject));
    p.addPage();
    return p;
  }

  private font(bold?: boolean): PDFFont {
    return bold ? this.bold : this.regular;
  }

  addPage(): void {
    this.page = this.doc.addPage([PAGE.width, PAGE.height]);
    this.pages.push(this.page);
    this.y = PAGE.height - MARGIN;
  }

  /** Current cursor, as a distance from the top of the page. */
  get top(): number {
    return PAGE.height - this.y;
  }

  get remaining(): number {
    return this.y - MARGIN - FOOTER_RESERVE;
  }

  gap(h: number): void {
    this.y -= h;
  }

  /** Break to a new page if `height` will not fit above the footer. */
  ensure(height: number): void {
    if (this.remaining < height) this.addPage();
  }

  widthOf(text: string, size: number, bold?: boolean): number {
    return this.font(bold).widthOfTextAtSize(sanitize(text), size);
  }

  /**
   * Greedy word wrap. Words longer than the measure (a URL, a 60-character
   * skill string) are split mid-word rather than overflowing the column.
   */
  wrap(text: string, width: number, size: number, bold?: boolean): string[] {
    const font = this.font(bold);
    const lines: string[] = [];
    for (const paragraph of sanitize(text).split('\n')) {
      if (paragraph === '') {
        lines.push('');
        continue;
      }
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        if (font.widthOfTextAtSize(word, size) <= width) {
          line = word;
          continue;
        }
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > width) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  /**
   * Draw at an absolute position without touching the cursor. Honours
   * `align` within `width`, which is what lets a header block sit
   * right-aligned beside flowing content.
   */
  at(text: string, x: number, yFromTop: number, o: TextOpts = {}): void {
    const size = o.size ?? 10;
    const clean = sanitize(text);
    let dx = x;
    if (o.width && o.align === 'right') dx = x + o.width - this.widthOf(clean, size, o.bold);
    else if (o.width && o.align === 'center') {
      dx = x + (o.width - this.widthOf(clean, size, o.bold)) / 2;
    }
    this.page.drawText(clean, {
      x: dx,
      y: PAGE.height - yFromTop - size,
      size,
      font: this.font(o.bold),
      color: o.color ?? INK,
    });
  }

  /**
   * Draw flowing text at the cursor and advance it. Returns the height used.
   * Breaks pages between lines, so a long paragraph continues overleaf
   * instead of being clipped.
   */
  text(body: string, o: TextOpts = {}): number {
    const size = o.size ?? 10;
    const lh = o.lineHeight ?? size * 1.38;
    const width = o.width ?? CONTENT_WIDTH;
    const x = o.x ?? MARGIN;
    let lines = this.wrap(body, width, size, o.bold);
    if (o.maxLines && lines.length > o.maxLines) {
      lines = lines.slice(0, o.maxLines);
      const last = lines[lines.length - 1] ?? '';
      lines[lines.length - 1] = `${last.replace(/[\s.]+$/, '')}...`;
    }
    const start = this.y;
    for (const line of lines) {
      this.ensure(lh);
      let dx = x;
      if (o.align === 'right') dx = x + width - this.widthOf(line, size, o.bold);
      else if (o.align === 'center') dx = x + (width - this.widthOf(line, size, o.bold)) / 2;
      this.page.drawText(line, {
        x: dx,
        y: this.y - size,
        size,
        font: this.font(o.bold),
        color: o.color ?? INK,
      });
      this.y -= lh;
    }
    return start - this.y;
  }

  /** A columnar row. Cells wrap independently; the row is as tall as the tallest. */
  row(cells: Cell[], o: { size?: number; gutter?: number; lineHeight?: number } = {}): number {
    const size = o.size ?? 10;
    const lh = o.lineHeight ?? size * 1.35;
    const gutter = o.gutter ?? 10;
    const wrapped = cells.map((c) => this.wrap(c.text, c.width, c.size ?? size, c.bold));
    const height = Math.max(...wrapped.map((w) => w.length)) * lh;
    this.ensure(height);
    const top = this.y;
    let x = MARGIN;
    cells.forEach((cell, i) => {
      const cellSize = cell.size ?? size;
      (wrapped[i] ?? []).forEach((line, li) => {
        const w = this.widthOf(line, cellSize, cell.bold);
        this.page.drawText(line, {
          x: cell.align === 'right' ? x + cell.width - w : x,
          y: top - cellSize - li * lh,
          size: cellSize,
          font: this.font(cell.bold),
          color: cell.color ?? INK,
        });
      });
      x += cell.width + gutter;
    });
    this.y = top - height;
    return height;
  }

  rule(o: { color?: RGB; thickness?: number; width?: number; x?: number } = {}): void {
    this.ensure(2);
    const x = o.x ?? MARGIN;
    this.page.drawLine({
      start: { x, y: this.y },
      end: { x: x + (o.width ?? CONTENT_WIDTH), y: this.y },
      thickness: o.thickness ?? 0.75,
      color: o.color ?? RULE,
    });
    this.y -= 2;
  }

  /** A filled block, for totals panels and header bands. */
  box(height: number, o: { color?: RGB; x?: number; width?: number } = {}): void {
    this.ensure(height);
    this.page.drawRectangle({
      x: o.x ?? MARGIN,
      y: this.y - height,
      width: o.width ?? CONTENT_WIDTH,
      height,
      color: o.color ?? rgb(0.973, 0.98, 0.988),
    });
  }

  /**
   * Stamp a footer on every page. Called last, because the page count is not
   * known until the content has been laid out.
   */
  footer(left: string): void {
    const total = this.pages.length;
    this.pages.forEach((page, i) => {
      page.drawLine({
        start: { x: MARGIN, y: MARGIN + 26 },
        end: { x: PAGE.width - MARGIN, y: MARGIN + 26 },
        thickness: 0.75,
        color: RULE,
      });
      page.drawText(sanitize(left), {
        x: MARGIN,
        y: MARGIN + 12,
        size: 8,
        font: this.regular,
        color: FAINT,
      });
      const label = `Page ${i + 1} of ${total}`;
      page.drawText(label, {
        x: PAGE.width - MARGIN - this.regular.widthOfTextAtSize(label, 8),
        y: MARGIN + 12,
        size: 8,
        font: this.regular,
        color: FAINT,
      });
    });
  }

  async save(): Promise<Buffer> {
    return Buffer.from(await this.doc.save());
  }
}
