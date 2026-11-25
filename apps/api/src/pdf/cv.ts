import type { CvBlock } from '@soloops/shared';
import {
  ACCENT,
  CONTENT_WIDTH,
  FAINT,
  INK,
  MARGIN,
  MUTED,
  Pdf,
  dateLong,
} from './layout.ts';

export interface CvPdfInput {
  name: string;
  headline: string;
  summary: string;
  email: string | null;
  phone: string | null;
  links: Array<{ label: string; url: string }>;
  /** Already filtered to the enabled blocks, in render order. */
  blocks: CvBlock[];
  /** Printed in the footer so a candidate can tell two tailorings apart. */
  tailoredFor?: { company: string; role: string } | null;
  atsScore?: number | null;
  /**
   * Stamped into the document metadata to keep the render deterministic --
   * see Pdf.create. Callers pass the tailoring run's createdAt, which never
   * changes, so re-filing the same tailoring is a no-op in Drive.
   */
  date?: Date;
}

const SECTION_TITLE: Record<CvBlock['kind'], string> = {
  experience: 'Experience',
  project: 'Selected projects',
  education: 'Education',
  certification: 'Certifications',
  skill_group: 'Skills',
};

/** Reading order of a consulting CV: what you did, then proof, then credentials. */
const SECTION_ORDER: CvBlock['kind'][] = [
  'experience',
  'project',
  'skill_group',
  'certification',
  'education',
];

function dateRange(block: CvBlock): string {
  const fmt = (d: string | null) => {
    if (!d) return '';
    return /^\d{4}-\d{2}-\d{2}/.test(d) ? dateLong(d) : d;
  };
  const start = fmt(block.startDate);
  const end = block.endDate ? fmt(block.endDate) : start ? 'Present' : '';
  if (!start && !end) return '';
  return start && end ? `${start} — ${end}` : start || end;
}

/**
 * Render a tailored CV.
 *
 * Takes only what it is given: the blocks passed in are already the enabled,
 * tailored ones, so this module cannot promote a block the user switched off
 * or invent a line the tailoring step did not produce. The same no-invention
 * rule the model is held to is enforced structurally here.
 */
export async function renderCvPdf(input: CvPdfInput): Promise<Buffer> {
  const pdf = await Pdf.create({
    title: input.tailoredFor
      ? `${input.name} — CV for ${input.tailoredFor.role}`
      : `${input.name} — CV`,
    author: input.name,
    subject: input.headline,
    date: input.date,
  });

  // ---- Masthead -----------------------------------------------------------
  pdf.text(input.name, { size: 20, bold: true });
  pdf.gap(3);
  if (input.headline) {
    pdf.text(input.headline, { size: 10.5, color: ACCENT });
    pdf.gap(2);
  }

  const contact = [
    input.email,
    input.phone,
    ...input.links.map((l) => `${l.label}: ${l.url.replace(/^https?:\/\//, '')}`),
  ].filter((v): v is string => Boolean(v));
  if (contact.length > 0) {
    pdf.gap(3);
    pdf.text(contact.join('  ·  '), { size: 8.5, color: MUTED });
  }

  pdf.gap(10);
  pdf.rule({ color: INK, thickness: 1.2 });
  pdf.gap(14);

  // ---- Summary ------------------------------------------------------------
  if (input.summary.trim()) {
    pdf.text(input.summary, { size: 9.5, lineHeight: 13.5, color: INK });
    pdf.gap(14);
  }

  // ---- Sections -----------------------------------------------------------
  const byKind = new Map<CvBlock['kind'], CvBlock[]>();
  for (const block of input.blocks) {
    const list = byKind.get(block.kind) ?? [];
    list.push(block);
    byKind.set(block.kind, list);
  }

  for (const kind of SECTION_ORDER) {
    const blocks = byKind.get(kind);
    if (!blocks || blocks.length === 0) continue;

    // Don't leave a section heading stranded at the foot of a page.
    pdf.ensure(46);
    pdf.text(SECTION_TITLE[kind].toUpperCase(), { size: 8, bold: true, color: FAINT });
    pdf.gap(3);
    pdf.rule();
    pdf.gap(9);

    for (const block of blocks) {
      if (kind === 'skill_group') {
        // Skills read as a dense label/value line, not a dated entry.
        pdf.row([
          { text: block.title, width: 130, size: 9.5, bold: true },
          {
            text: block.skills.length > 0 ? block.skills.join(', ') : block.bullets.join(', '),
            width: CONTENT_WIDTH - 140,
            size: 9.5,
            color: MUTED,
          },
        ]);
        pdf.gap(7);
        continue;
      }

      const range = dateRange(block);
      pdf.ensure(34);
      pdf.row([
        { text: block.title, width: CONTENT_WIDTH - 150, size: 10.5, bold: true },
        { text: range, width: 150, align: 'right', size: 9, color: MUTED },
      ]);
      if (block.organisation) {
        pdf.gap(1);
        pdf.text(block.organisation, { size: 9.5, color: ACCENT });
      }
      pdf.gap(5);

      for (const bullet of block.bullets) {
        pdf.ensure(13);
        const before = pdf.top;
        pdf.text('•', { size: 9.5, x: MARGIN + 2, width: 10, color: MUTED });
        pdf.gap(-(pdf.top - before));
        pdf.text(bullet, {
          size: 9.5,
          x: MARGIN + 14,
          width: CONTENT_WIDTH - 14,
          lineHeight: 13,
        });
        pdf.gap(2);
      }

      if (block.skills.length > 0) {
        pdf.gap(2);
        pdf.text(block.skills.join('  ·  '), {
          size: 8,
          x: MARGIN + 14,
          width: CONTENT_WIDTH - 14,
          color: FAINT,
        });
      }
      pdf.gap(11);
    }
    pdf.gap(4);
  }

  const footerBits = [input.name];
  if (input.tailoredFor) {
    footerBits.push(`Tailored for ${input.tailoredFor.role} at ${input.tailoredFor.company}`);
  }
  if (typeof input.atsScore === 'number') footerBits.push(`ATS ${input.atsScore}`);
  pdf.footer(footerBits.join('  ·  '));
  return pdf.save();
}
