#!/usr/bin/env node
/**
 * Refresh src/stitch-theme.json from the Stitch MCP server.
 *
 * The MCP server is reachable over plain HTTP, so this does not need an agent
 * in the loop: it calls `list_projects` and writes the matching project's
 * `designTheme` back into the token package. Run `npm run tokens:sync`.
 *
 *   STITCH_API_KEY   X-Goog-Api-Key for stitch.googleapis.com (see .mcp.json)
 *   STITCH_PROJECT   numeric project id (default: SoloOps Freelance Command Center)
 */
import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'src', 'stitch-theme.json');
const ENDPOINT = 'https://stitch.googleapis.com/mcp';
const PROJECT = process.env.STITCH_PROJECT ?? '3924971908541502101';

const apiKey = process.env.STITCH_API_KEY;
if (!apiKey) {
  console.error('STITCH_API_KEY is not set. Copy it from .mcp.json (google-stitch > headers).');
  process.exit(1);
}

async function rpc(method, params) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Goog-Api-Key': apiKey,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method} -> HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  // The endpoint may answer as SSE; take the last `data:` frame.
  const frame = text.includes('data:')
    ? text.split('\n').filter((l) => l.startsWith('data:')).pop().slice(5)
    : text;
  const body = JSON.parse(frame);
  if (body.error) throw new Error(`${method} -> ${JSON.stringify(body.error)}`);
  return body.result;
}

const result = await rpc('tools/call', { name: 'list_projects', arguments: {} });
const payload = JSON.parse(result.content.find((c) => c.type === 'text').text);
const project = payload.projects.find((p) => p.name.endsWith(`/${PROJECT}`));
if (!project) throw new Error(`project ${PROJECT} not in list_projects response`);

const previous = JSON.parse(await readFile(OUT, 'utf8'));
const t = project.designTheme;
const next = {
  _source: {
    ...previous._source,
    project: project.name,
    title: project.title,
    pulledAt: new Date().toISOString().slice(0, 10),
  },
  bodyFontFamily: t.bodyFontFamily,
  headlineFontFamily: t.headlineFontFamily,
  labelFontFamily: t.labelFontFamily,
  colorMode: t.colorMode,
  roundness: t.roundness,
  overridePrimaryColor: t.overridePrimaryColor,
  overrideSecondaryColor: t.overrideSecondaryColor,
  overrideTertiaryColor: t.overrideTertiaryColor,
  overrideNeutralColor: t.overrideNeutralColor,
  namedColors: t.namedColors,
  spacing: t.spacing,
  typography: t.typography,
};

await writeFile(OUT, `${JSON.stringify(next, null, 2)}\n`);
console.log(`tokens: wrote ${Object.keys(t.namedColors).length} colours and ${Object.keys(t.typography).length} type styles from "${project.title}"`);
