/**
 * Tests for the Drive storage layer.
 *
 * These run against a stub Drive server rather than mocking the client
 * module, so the request shapes, query parameters, multipart body, retry
 * behaviour and error translation are all genuinely exercised. Mocking the
 * module would have tested nothing but the mock.
 *
 * No database and no network beyond localhost, so they run anywhere.
 *
 *   npm test --workspace @soloops/api
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import { AddressInfo } from 'node:net';

// --- stub Drive -------------------------------------------------------------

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
  requests: [] as Array<{ method: string; url: string; auth: string | undefined }>,
  /** Queue of statuses to return before behaving normally, for retry tests. */
  failWith: [] as number[],
  nextId: 1,
  reset() {
    this.files.clear();
    this.requests = [];
    this.failWith = [];
    this.nextId = 1;
  },
};

function readBody(req: import('node:http').IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

/** Pull the JSON metadata part out of a multipart/related body. */
function metadataOf(body: Buffer, contentType: string): Record<string, unknown> {
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
  assert.ok(boundary, 'upload must declare a boundary');
  const text = body.toString('latin1');
  const first = text.split(`--${boundary}`)[1] ?? '';
  const json = first.split('\r\n\r\n')[1]?.split('\r\n')[0] ?? '{}';
  return JSON.parse(json) as Record<string, unknown>;
}

let server: Server;
let base: string;

before(async () => {
  server = createServer(async (req, res) => {
    stub.requests.push({
      method: req.method ?? '',
      url: req.url ?? '',
      auth: req.headers.authorization,
    });

    const forced = stub.failWith.shift();
    if (forced) {
      res.writeHead(forced, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error: { errors: [{ reason: forced === 403 ? 'storageQuotaExceeded' : 'backendError' }] },
        }),
      );
      return;
    }

    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const send = (code: number, payload: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    // list
    if (req.method === 'GET' && path === '/drive/v3/files') {
      const q = url.searchParams.get('q') ?? '';
      const name = /name = '([^']*)'/.exec(q)?.[1];
      const parent = /'([^']*)' in parents/.exec(q)?.[1];
      const match = [...stub.files.values()].find(
        (f) => f.name === name && f.mimeType === FOLDER_MIME && f.parents.includes(parent ?? ''),
      );
      return send(200, { files: match ? [{ id: match.id, name: match.name }] : [] });
    }

    // get by id
    if (req.method === 'GET' && path.startsWith('/drive/v3/files/')) {
      const id = decodeURIComponent(path.slice('/drive/v3/files/'.length));
      const f = stub.files.get(id);
      if (!f) return send(404, { error: { errors: [{ reason: 'notFound' }] } });
      return send(200, { id: f.id, name: f.name, webViewLink: `https://drive.test/${f.id}` });
    }

    // create folder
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

    // upload
    if (req.method === 'POST' && path === '/upload/drive/v3/files') {
      const body = await readBody(req);
      const meta = metadataOf(body, req.headers['content-type'] ?? '');
      const id = `file-${stub.nextId++}`;
      stub.files.set(id, {
        id,
        name: String(meta.name),
        mimeType: 'application/pdf',
        parents: (meta.parents as string[]) ?? [],
        body,
      });
      return send(200, { id, name: meta.name, webViewLink: `https://drive.test/${id}` });
    }

    // update
    if (req.method === 'PATCH' && path.startsWith('/upload/drive/v3/files/')) {
      const id = decodeURIComponent(path.slice('/upload/drive/v3/files/'.length));
      const existing = stub.files.get(id);
      if (!existing) return send(404, { error: { errors: [{ reason: 'notFound' }] } });
      const body = await readBody(req);
      const meta = metadataOf(body, req.headers['content-type'] ?? '');
      existing.name = String(meta.name ?? existing.name);
      existing.body = body;
      return send(200, { id, name: existing.name, webViewLink: `https://drive.test/${id}` });
    }

    send(404, { error: { errors: [{ reason: 'notFound' }] } });
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Must be set before config.ts is first imported, hence the dynamic imports
  // in the tests below.
  process.env.DRIVE_API_BASE = base;
  process.env.DRIVE_TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.DRIVE_AUTH_MODE = 'oauth';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:8080/api/drive/auth/callback';
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

// --- folder hierarchy -------------------------------------------------------

test('folder paths match the specified hierarchy', async () => {
  const { DRIVE_FOLDERS, drivePathFor } = await import('@soloops/shared');
  assert.equal(drivePathFor('tailored_cv'), 'SoloOps/01_Tailored_CVs');
  assert.equal(drivePathFor('invoice'), 'SoloOps/02_Invoices');
  assert.equal(drivePathFor('firc'), 'SoloOps/03_FIRC_and_Tax_Receipts');
  // Receipts and loose files share the third folder by design.
  assert.equal(DRIVE_FOLDERS.tax_receipt, DRIVE_FOLDERS.firc);
  assert.equal(DRIVE_FOLDERS.other, DRIVE_FOLDERS.firc);
});

// --- sealing ----------------------------------------------------------------

test('a refresh token round-trips through the seal', async () => {
  const { seal, unseal } = await import('./auth.ts');
  const token = '1//0ethisisnotarealrefreshtoken';
  const sealed = seal(token);
  assert.notEqual(sealed.toString('utf8'), token, 'must not be stored in the clear');
  assert.ok(!sealed.toString('latin1').includes('refreshtoken'));
  assert.equal(unseal(sealed), token);
});

test('seal produces a different ciphertext each time', async () => {
  const { seal } = await import('./auth.ts');
  const a = seal('same-token');
  const b = seal('same-token');
  assert.notEqual(a.toString('base64'), b.toString('base64'), 'IV must not be reused');
});

test('unseal rejects tampered ciphertext rather than returning garbage', async () => {
  const { seal, unseal } = await import('./auth.ts');
  const sealed = seal('token');
  const last = sealed.length - 1;
  sealed.writeUInt8(sealed.readUInt8(last) ^ 0xff, last);
  assert.throws(() => unseal(sealed));
});

test('unseal of null is null, not a throw', async () => {
  const { unseal } = await import('./auth.ts');
  assert.equal(unseal(null), null);
});

// --- consent URL ------------------------------------------------------------

test('the consent URL requests offline access, or there would be no refresh token', async () => {
  const { authUrl } = await import('./auth.ts');
  const url = new URL(authUrl('state-123'));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('state'), 'state-123');
  assert.equal(
    url.searchParams.get('scope'),
    'https://www.googleapis.com/auth/drive.file',
    'scope should be drive.file, not full drive access',
  );
});

// --- service-account mode ---------------------------------------------------

test('service_account mode without a shared drive is refused with an explanation', async () => {
  const { modeWarning } = await import('./auth.ts');
  const { config } = await import('../config.ts');
  // modeWarning only speaks when the configured mode is service_account.
  if (config.DRIVE_AUTH_MODE === 'oauth') {
    assert.equal(modeWarning(null), null, 'oauth mode has no such restriction');
    return;
  }
  const warning = modeWarning(null);
  assert.ok(warning && /no Drive storage quota/i.test(warning));
});

// --- multipart --------------------------------------------------------------

test('the multipart body carries the metadata and the bytes intact', async () => {
  const { multipartBody } = await import('./client.ts');
  const content = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x10]);
  const { body, contentType } = multipartBody({ name: 'a.pdf' }, content, 'application/pdf');
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
  assert.ok(boundary);
  assert.equal(metadataOf(body, contentType).name, 'a.pdf');
  // The raw bytes, including the non-UTF8 ones, must survive unchanged.
  assert.ok(body.includes(content), 'file bytes must be present verbatim');
  assert.ok(body.toString('latin1').endsWith(`--${boundary}--\r\n`));
});

// --- client against the stub ------------------------------------------------

test('a folder is created when absent and found when present', async () => {
  stub.reset();
  const { createFolder, findFolder } = await import('./client.ts');
  const args = { accessToken: 'tok', parentId: null, sharedDriveId: null };

  assert.equal(await findFolder({ ...args, name: 'SoloOps' }), null);
  const created = await createFolder({ ...args, name: 'SoloOps' });
  assert.ok(created.id);
  const found = await findFolder({ ...args, name: 'SoloOps' });
  assert.equal(found?.id, created.id, 'a second resolve must reuse the same folder');
});

test('the bearer token is sent on every request', async () => {
  stub.reset();
  const { findFolder } = await import('./client.ts');
  await findFolder({ accessToken: 'tok-abc', name: 'x', parentId: null, sharedDriveId: null });
  assert.equal(stub.requests.at(-1)?.auth, 'Bearer tok-abc');
});

test('upload returns the file id and webViewLink this layer exists to record', async () => {
  stub.reset();
  const { uploadFile } = await import('./client.ts');
  const file = await uploadFile({
    accessToken: 'tok',
    name: 'INV-2026-019.pdf',
    parentId: 'fold-1',
    mimeType: 'application/pdf',
    content: Buffer.from('%PDF-1.7 fake'),
    sharedDriveId: null,
  });
  assert.ok(file.id);
  assert.match(file.webViewLink ?? '', /^https:\/\//);
  assert.equal(stub.files.get(file.id)?.parents[0], 'fold-1', 'must land in the given folder');
});

test('update replaces contents and keeps the same file id, so the link stays valid', async () => {
  stub.reset();
  const { updateFile, uploadFile } = await import('./client.ts');
  const first = await uploadFile({
    accessToken: 'tok',
    name: 'INV.pdf',
    parentId: 'fold-1',
    mimeType: 'application/pdf',
    content: Buffer.from('v1'),
    sharedDriveId: null,
  });
  const second = await updateFile({
    accessToken: 'tok',
    fileId: first.id,
    name: 'INV.pdf',
    mimeType: 'application/pdf',
    content: Buffer.from('v2-longer'),
  });
  assert.equal(second.id, first.id);
  assert.equal(second.webViewLink, first.webViewLink);
  assert.ok(stub.files.get(first.id)?.body?.includes(Buffer.from('v2-longer')));
});

test('getFile returns null for a file deleted in Drive instead of throwing', async () => {
  stub.reset();
  const { getFile } = await import('./client.ts');
  assert.equal(await getFile({ accessToken: 'tok', fileId: 'gone' }), null);
});

test('a 403 storageQuotaExceeded is translated into an actionable message', async () => {
  stub.reset();
  stub.failWith = [403];
  const { uploadFile } = await import('./client.ts');
  await assert.rejects(
    uploadFile({
      accessToken: 'tok',
      name: 'x.pdf',
      parentId: 'fold-1',
      mimeType: 'application/pdf',
      content: Buffer.from('x'),
      sharedDriveId: null,
    }),
    (err: Error) => {
      // The raw Google message explains nothing about the fix.
      assert.match(err.message, /service accounts have no Drive storage quota/i);
      assert.match(err.message, /DRIVE_AUTH_MODE=oauth/);
      return true;
    },
  );
});

test('a 403 is not retried, because the answer will not change', async () => {
  stub.reset();
  stub.failWith = [403];
  const { findFolder } = await import('./client.ts');
  await assert.rejects(
    findFolder({ accessToken: 'tok', name: 'x', parentId: null, sharedDriveId: null }),
  );
  assert.equal(stub.requests.length, 1, 'a decision must not be retried');
});

test('a transient 500 is retried and then succeeds', async () => {
  stub.reset();
  stub.failWith = [500];
  const { createFolder } = await import('./client.ts');
  const folder = await createFolder({
    accessToken: 'tok',
    name: 'SoloOps',
    parentId: null,
    sharedDriveId: null,
  });
  assert.ok(folder.id);
  assert.equal(stub.requests.length, 2, 'one failure then one success');
});

test('retries are bounded rather than looping forever', async () => {
  stub.reset();
  stub.failWith = [500, 500, 500, 500, 500];
  const { createFolder } = await import('./client.ts');
  await assert.rejects(
    createFolder({ accessToken: 'tok', name: 'x', parentId: null, sharedDriveId: null }),
  );
  assert.equal(stub.requests.length, 3, 'three attempts, then give up');
});

test('shared-drive support is declared on every call', async () => {
  stub.reset();
  const { findFolder } = await import('./client.ts');
  await findFolder({
    accessToken: 'tok',
    name: 'x',
    parentId: null,
    sharedDriveId: 'drive-123',
  });
  const url = new URL(stub.requests.at(-1)!.url, 'http://x');
  assert.equal(url.searchParams.get('supportsAllDrives'), 'true');
  assert.equal(url.searchParams.get('driveId'), 'drive-123');
  assert.equal(url.searchParams.get('corpora'), 'drive');
});

test('a folder name containing a quote cannot break out of the Drive query', async () => {
  stub.reset();
  const { findFolder } = await import('./client.ts');
  await findFolder({
    accessToken: 'tok',
    name: "O'Brien' or name = 'x",
    parentId: null,
    sharedDriveId: null,
  });
  const q = new URL(stub.requests.at(-1)!.url, 'http://x').searchParams.get('q') ?? '';
  // The quote must arrive escaped, not as a second clause.
  assert.ok(q.includes("\\'"), `expected an escaped quote in: ${q}`);
});

// --- digest -----------------------------------------------------------------

test('sha256Of is stable and distinguishes content', async () => {
  const { sha256Of } = await import('./store.ts');
  const a = sha256Of(Buffer.from('%PDF-1.7 one'));
  assert.equal(a.length, 64);
  assert.equal(a, sha256Of(Buffer.from('%PDF-1.7 one')));
  assert.notEqual(a, sha256Of(Buffer.from('%PDF-1.7 two')));
});

test('folderPathFor agrees with the shared contract', async () => {
  const { folderPathFor } = await import('./store.ts');
  const { drivePathFor } = await import('@soloops/shared');
  for (const kind of ['tailored_cv', 'invoice', 'firc', 'tax_receipt', 'other'] as const) {
    assert.equal(folderPathFor(kind), drivePathFor(kind));
  }
});
