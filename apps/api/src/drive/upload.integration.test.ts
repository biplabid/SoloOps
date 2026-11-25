/**
 * End-to-end test of the Drive upload path.
 *
 * Real Postgres, real `storeDocument`, real folder resolution, real multipart
 * HTTP -- with a stub standing in for Google's two endpoints (the OAuth token
 * exchange and Drive v3). Google's own endpoints need a browser consent step,
 * so this is the furthest the path can be driven without a human; it covers
 * everything this codebase owns.
 *
 * OPT-IN. This test writes to, and then cleans up in, whichever database the
 * environment points at -- including the dev user's `drive_credentials`. Once
 * a real Google account is connected, letting it run as part of `npm test`
 * would delete that connection and orphan the files already in Drive. So it
 * runs only when asked:
 *
 *   DRIVE_INTEGRATION=1 npm test --workspace @soloops/api
 *
 * and skips otherwise, along with skipping when no database is reachable.
 */
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';

const USER_ID = '00000000-0000-4000-8000-000000000001';

interface StubFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  body?: Buffer;
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

const stub = {
  files: new Map<string, StubFile>(),
  uploads: [] as Array<{ name: string; parents: string[]; bytes: number }>,
  patches: [] as Array<{ id: string; bytes: number }>,
  tokenCalls: 0,
  nextId: 1,
  reset() {
    this.files.clear();
    this.uploads = [];
    this.patches = [];
    this.tokenCalls = 0;
    this.nextId = 1;
  },
};

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function metadataOf(body: Buffer, contentType: string): Record<string, unknown> {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1] ?? '';
  const text = body.toString('latin1');
  const first = text.split(`--${boundary}`)[1] ?? '';
  const json = first.split('\r\n\r\n')[1]?.split('\r\n')[0] ?? '{}';
  return JSON.parse(json) as Record<string, unknown>;
}

let server: Server;
let dbUp = false;
/** Opt-in guard: see the file header. */
const enabled = process.env.DRIVE_INTEGRATION === '1';

// Modules are imported dynamically, after the env points at the stub.
type Mod = {
  store: typeof import('./store.ts');
  auth: typeof import('./auth.ts');
  pool: typeof import('../db/pool.ts');
};
let mod: Mod;

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const send = (code: number, payload: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    // --- stub OAuth token endpoint ---
    if (req.method === 'POST' && path === '/token') {
      stub.tokenCalls++;
      const form = new URLSearchParams((await readBody(req)).toString('utf8'));
      assert.equal(form.get('grant_type'), 'refresh_token');
      assert.ok(form.get('refresh_token'), 'the sealed token must be sent back unsealed');
      return send(200, { access_token: `at-${stub.tokenCalls}`, expires_in: 3600 });
    }

    // --- stub Drive v3 ---
    if (req.method === 'GET' && path === '/drive/v3/files') {
      const q = url.searchParams.get('q') ?? '';
      const name = /name = '([^']*)'/.exec(q)?.[1];
      const parent = /'([^']*)' in parents/.exec(q)?.[1];
      const match = [...stub.files.values()].find(
        (f) => f.name === name && f.mimeType === FOLDER_MIME && f.parents.includes(parent ?? ''),
      );
      return send(200, { files: match ? [{ id: match.id, name: match.name }] : [] });
    }
    if (req.method === 'GET' && path.startsWith('/drive/v3/files/')) {
      const id = decodeURIComponent(path.slice('/drive/v3/files/'.length));
      const f = stub.files.get(id);
      if (!f) return send(404, { error: { errors: [{ reason: 'notFound' }] } });
      return send(200, { id: f.id, name: f.name, webViewLink: `https://drive.test/${f.id}` });
    }
    if (req.method === 'POST' && path === '/drive/v3/files') {
      const meta = JSON.parse((await readBody(req)).toString('utf8')) as StubFile;
      const id = `fold-${stub.nextId++}`;
      stub.files.set(id, {
        id,
        name: meta.name,
        mimeType: meta.mimeType,
        parents: meta.parents ?? [],
      });
      return send(200, { id, name: meta.name });
    }
    if (req.method === 'POST' && path === '/upload/drive/v3/files') {
      const body = await readBody(req);
      const meta = metadataOf(body, req.headers['content-type'] ?? '');
      const id = `file-${stub.nextId++}`;
      const parents = (meta.parents as string[]) ?? [];
      stub.files.set(id, { id, name: String(meta.name), mimeType: 'application/pdf', parents, body });
      stub.uploads.push({ name: String(meta.name), parents, bytes: body.length });
      return send(200, { id, name: meta.name, webViewLink: `https://drive.test/${id}` });
    }
    if (req.method === 'PATCH' && path.startsWith('/upload/drive/v3/files/')) {
      const id = decodeURIComponent(path.slice('/upload/drive/v3/files/'.length));
      const existing = stub.files.get(id);
      if (!existing) return send(404, { error: { errors: [{ reason: 'notFound' }] } });
      const body = await readBody(req);
      existing.body = body;
      stub.patches.push({ id, bytes: body.length });
      return send(200, { id, name: existing.name, webViewLink: `https://drive.test/${id}` });
    }
    send(404, { error: { errors: [{ reason: 'notFound' }] } });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  process.env.DRIVE_API_BASE = base;
  process.env.GOOGLE_OAUTH_BASE = base;
  process.env.DRIVE_AUTH_MODE = 'oauth';
  process.env.DRIVE_TOKEN_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.GOOGLE_CLIENT_ID = 'stub-client';
  process.env.GOOGLE_CLIENT_SECRET = 'stub-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8080/api/drive/auth/callback';

  mod = {
    store: await import('./store.ts'),
    auth: await import('./auth.ts'),
    pool: await import('../db/pool.ts'),
  };

  if (!enabled) return;
  dbUp = (await mod.pool.healthcheck().catch(() => ({ ok: false }))).ok;
  if (!dbUp) return;

  // A credential whose refresh token the stub will accept.
  await mod.pool.query(
    `INSERT INTO drive_credentials
       (user_id, auth_mode, google_email, refresh_token_sealed, scopes, connected_at)
     VALUES ($1, 'oauth', 'stub@example.com', $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET
       auth_mode = 'oauth',
       refresh_token_sealed = EXCLUDED.refresh_token_sealed,
       access_token_sealed = NULL,
       access_token_expires_at = NULL,
       connected_at = now(),
       last_error = NULL`,
    [USER_ID, mod.auth.seal('stub-refresh-token'), mod.auth.DRIVE_SCOPES],
  );
});

after(async () => {
  if (enabled && dbUp && mod?.pool) {
    // Leave the database as it was found.
    await mod.pool.query('DELETE FROM documents WHERE user_id = $1', [USER_ID]).catch(() => {});
    await mod.pool.query('DELETE FROM drive_folders WHERE user_id = $1', [USER_ID]).catch(() => {});
    await mod.pool
      .query('DELETE FROM drive_credentials WHERE user_id = $1', [USER_ID])
      .catch(() => {});
    await mod.pool.closePool().catch(() => {});
  }
  await new Promise<void>((r) => server.close(() => r()));
});

describe('drive upload path', () => {
  test('files a document, creating the hierarchy and recording the Drive ids', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    stub.reset();
    await mod.pool.query('DELETE FROM documents WHERE user_id = $1', [USER_ID]);
    await mod.pool.query('DELETE FROM drive_folders WHERE user_id = $1', [USER_ID]);

    const content = Buffer.from('%PDF-1.7 invoice bytes');
    const doc = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'invoice',
      filename: 'INV-TEST-001.pdf',
      mimeType: 'application/pdf',
      content,
    });

    assert.equal(doc.state, 'stored');
    assert.ok(doc.driveFileId, 'drive_file_id must be recorded');
    assert.match(doc.webViewLink ?? '', /^https:\/\/drive\.test\//);
    assert.equal(doc.driveFolderPath, 'SoloOps/02_Invoices');
    assert.equal(doc.byteSize, content.length);
    assert.ok(doc.uploadedAt, 'uploaded_at must be set');

    // The hierarchy was created parent-first, not flat.
    const soloops = [...stub.files.values()].find((f) => f.name === 'SoloOps');
    const invoices = [...stub.files.values()].find((f) => f.name === '02_Invoices');
    assert.ok(soloops && invoices);
    assert.deepEqual(invoices.parents, [soloops.id], '02_Invoices must sit inside SoloOps');

    // And the file landed in the leaf folder.
    assert.equal(stub.uploads.length, 1);
    assert.deepEqual(stub.uploads[0]?.parents, [invoices.id]);

    // The bytes arrived intact inside the multipart body.
    assert.ok(stub.files.get(doc.driveFileId!)?.body?.includes(content));
  });

  test('the folder cache is persisted, so a second upload does not re-create it', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    const { rows } = await mod.pool.query<{ path: string }>(
      'SELECT path FROM drive_folders WHERE user_id = $1 ORDER BY path',
      [USER_ID],
    );
    assert.deepEqual(
      rows.map((r) => r.path),
      ['SoloOps', 'SoloOps/02_Invoices'],
      'both segments should be cached',
    );

    const before = stub.files.size;
    await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'invoice',
      filename: 'INV-TEST-002.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('%PDF-1.7 second'),
    });
    const folders = [...stub.files.values()].filter((f) => f.mimeType === FOLDER_MIME);
    assert.equal(folders.length, 2, 'no duplicate folders');
    assert.ok(stub.files.size > before);
  });

  test('a CV is filed in its own folder', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    const doc = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'tailored_cv',
      filename: 'Asha-Rao-CV.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('%PDF-1.7 cv'),
    });
    assert.equal(doc.state, 'stored');
    assert.equal(doc.driveFolderPath, 'SoloOps/01_Tailored_CVs');
    const cvFolder = [...stub.files.values()].find((f) => f.name === '01_Tailored_CVs');
    const soloops = [...stub.files.values()].find((f) => f.name === 'SoloOps');
    assert.deepEqual(cvFolder?.parents, [soloops?.id], 'must reuse the existing SoloOps root');
  });

  test('a receipt and a FIRC share the third folder', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    const receipt = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'tax_receipt',
      filename: 'receipt.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('receipt'),
    });
    const firc = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'firc',
      filename: 'firc.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('firc'),
    });
    assert.equal(receipt.driveFolderPath, 'SoloOps/03_FIRC_and_Tax_Receipts');
    assert.equal(firc.driveFolderPath, 'SoloOps/03_FIRC_and_Tax_Receipts');
    assert.equal(
      [...stub.files.values()].filter((f) => f.name === '03_FIRC_and_Tax_Receipts').length,
      1,
      'one folder, not one per kind',
    );
  });

  test('re-filing identical bytes skips the upload entirely', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    stub.reset();
    await mod.pool.query('DELETE FROM documents WHERE user_id = $1', [USER_ID]);
    await mod.pool.query('DELETE FROM drive_folders WHERE user_id = $1', [USER_ID]);

    const invoiceId = await anInvoiceId();
    if (!invoiceId) return t.skip('no seeded invoice to attach to');
    const content = Buffer.from('%PDF-1.7 stable');

    const first = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'invoice',
      filename: 'INV-SAME.pdf',
      mimeType: 'application/pdf',
      content,
      invoiceId,
    });
    const uploadsAfterFirst = stub.uploads.length;

    const second = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'invoice',
      filename: 'INV-SAME.pdf',
      mimeType: 'application/pdf',
      content,
      invoiceId,
    });

    assert.equal(second.id, first.id, 'same document row');
    assert.equal(second.driveFileId, first.driveFileId);
    assert.equal(stub.uploads.length, uploadsAfterFirst, 'no second upload');
    assert.equal(stub.patches.length, 0, 'and no needless patch');
  });

  test('re-filing changed bytes patches the same Drive file, keeping the link', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    const invoiceId = await anInvoiceId();
    if (!invoiceId) return t.skip('no seeded invoice to attach to');

    const before = await mod.pool.query<{ driveFileId: string; webViewLink: string }>(
      `SELECT drive_file_id AS "driveFileId", drive_web_view_link AS "webViewLink"
         FROM documents WHERE user_id = $1 AND invoice_id = $2 AND kind = 'invoice'`,
      [USER_ID, invoiceId],
    );
    const original = before.rows[0];
    assert.ok(original, 'the previous test should have stored one');

    const updated = await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'invoice',
      filename: 'INV-SAME.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('%PDF-1.7 revised and longer'),
      invoiceId,
    });

    assert.equal(updated.driveFileId, original.driveFileId, 'file id must not change');
    assert.equal(updated.webViewLink, original.webViewLink, 'shared link must stay valid');
    assert.equal(stub.patches.length, 1, 'updated in place rather than re-uploaded');
    assert.equal(updated.state, 'stored');

    // One row per (invoice, kind) -- no duplicates accumulating.
    const { rows } = await mod.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM documents
        WHERE user_id = $1 AND invoice_id = $2 AND kind = 'invoice'`,
      [USER_ID, invoiceId],
    );
    assert.equal(rows[0]?.n, '1');
  });

  test('the access token is refreshed once and then reused', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    const calls = stub.tokenCalls;
    await mod.store.storeDocument({
      userId: USER_ID,
      kind: 'other',
      filename: 'misc.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('misc'),
    });
    assert.equal(stub.tokenCalls, calls, 'a cached, unexpired token must not be re-fetched');
  });

  test('a Drive failure is recorded on the row instead of vanishing', async (t) => {
    if (!enabled) return t.skip('set DRIVE_INTEGRATION=1 to run (writes to the real database)');
    if (!dbUp) return t.skip('no database reachable');
    // Point at a closed port: the upload cannot succeed.
    const { config } = await import('../config.ts');
    const good = config.DRIVE_API_BASE;
    (config as { DRIVE_API_BASE: string }).DRIVE_API_BASE = 'http://127.0.0.1:1';
    try {
      await assert.rejects(
        mod.store.storeDocument({
          userId: USER_ID,
          kind: 'tax_receipt',
          filename: 'doomed.pdf',
          mimeType: 'application/pdf',
          content: Buffer.from('doomed'),
        }),
      );
    } finally {
      (config as { DRIVE_API_BASE: string }).DRIVE_API_BASE = good;
    }

    const { rows } = await mod.pool.query<{ state: string; error: string; attempts: number }>(
      `SELECT state, error, attempts FROM documents
        WHERE user_id = $1 AND filename = 'doomed.pdf'`,
      [USER_ID],
    );
    assert.equal(rows[0]?.state, 'failed');
    assert.ok(rows[0]?.error, 'the reason must be stored');
    assert.ok((rows[0]?.attempts ?? 0) >= 1);
  });
});

async function anInvoiceId(): Promise<string | null> {
  const { rows } = await mod.pool.query<{ id: string }>(
    'SELECT id FROM invoices WHERE user_id = $1 ORDER BY created_at LIMIT 1',
    [USER_ID],
  );
  return rows[0]?.id ?? null;
}
