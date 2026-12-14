import { inflateSync } from 'node:zlib';

/**
 * Pull the drawn text back out of a rendered PDF.
 *
 * This exists for tests. Asserting that a renderer returned a valid PDF of
 * roughly the right size does not catch a template that silently stopped
 * drawing the SWIFT code or the zero-rated declaration -- the bytes still
 * look fine. Content streams are Flate-compressed, so the text has to be
 * inflated before it can be searched.
 *
 * It is a deliberately small reader: it finds stream objects, inflates the
 * ones that inflate, and collects the operands of the text-showing operators.
 * It makes no attempt to reconstruct layout, reading order or spacing.
 */
export function extractText(pdf: Buffer): string {
  const chunks: string[] = [];
  const haystack = pdf.toString('latin1');
  const streamToken = 'stream';
  let cursor = 0;

  while (cursor < haystack.length) {
    const start = haystack.indexOf(streamToken, cursor);
    if (start === -1) break;
    // `endstream` contains `stream`; skip those matches rather than
    // mis-measuring the next body from the middle of a keyword.
    if (haystack.startsWith('endstream', start - 3)) {
      cursor = start + streamToken.length;
      continue;
    }
    const end = haystack.indexOf('endstream', start);
    if (end === -1) break;

    // Skip the EOL that must follow the `stream` keyword.
    let from = start + streamToken.length;
    if (haystack[from] === '\r') from++;
    if (haystack[from] === '\n') from++;

    const raw = pdf.subarray(from, end);
    try {
      chunks.push(inflateSync(raw).toString('latin1'));
    } catch {
      // Not a Flate stream (or not a stream at all) -- ignore it.
    }
    cursor = end + 'endstream'.length;
  }

  const text: string[] = [];
  for (const content of chunks) {
    // PDF has two string forms and pdf-lib emits the hex one:
    //   (literal) Tj        and        <48454C4C4F> Tj
    // Both are handled so this reader is not tied to one producer.
    for (const m of content.matchAll(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g)) {
      const token = m[0];
      if (token.startsWith('(')) {
        text.push(decodePdfString(token.slice(1, -1)));
      } else {
        const hex = token.slice(1, -1).replace(/\s+/g, '');
        if (hex.length < 2 || hex.length % 2 !== 0) continue;
        text.push(Buffer.from(hex, 'hex').toString('latin1'));
      }
    }
  }
  return text.join('\n');
}

function decodePdfString(s: string): string {
  return s
    .replace(/\\([nrtbf()\\])/g, (_, c: string) => {
      const map: Record<string, string> = {
        n: '\n',
        r: '\r',
        t: '\t',
        b: '\b',
        f: '\f',
        '(': '(',
        ')': ')',
        '\\': '\\',
      };
      return map[c] ?? c;
    })
    .replace(/\\([0-7]{1,3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
}
