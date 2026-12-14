import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  DocumentListQuery,
  DocumentUpload,
  Uuid,
  type DriveStatus,
  type SoloOpsDocument,
} from '@soloops/shared';
import { config } from '../config.ts';
import { query } from '../db/pool.ts';
import { badRequest, notFound } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';
import { asyncRoute, body, paramsOf, queryOf, validate } from '../middleware/index.ts';
import {
  authUrl,
  disconnect,
  exchangeCode,
  isConfigured,
  loadCredential,
  modeWarning,
  saveOauthCredential,
} from '../drive/auth.ts';
import { DOCUMENT_SELECT, listFolders, storeDocument } from '../drive/store.ts';
import { pdfFilename } from '../pdf/filename.ts';

export const documentsRouter = Router();
export const driveRouter = Router();

const IdParam = z.object({ id: Uuid });

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

documentsRouter.get(
  '/',
  validate({ query: DocumentListQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, DocumentListQuery);
    const where: string[] = ['user_id = $1'];
    const params: unknown[] = [req.userId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace('$n', `$${params.length}`));
    };
    if (q.kind) add('kind = $n', q.kind);
    if (q.state) add('state = $n', q.state);
    if (q.invoiceId) add('invoice_id = $n', q.invoiceId);
    if (q.tailorRunId) add('tailor_run_id = $n', q.tailorRunId);
    if (q.deductionId) add('deduction_id = $n', q.deductionId);

    const clause = where.join(' AND ');
    const { rows: countRows } = await query<{ total: string }>(
      `SELECT count(*)::text AS total FROM documents WHERE ${clause}`,
      params,
    );
    const { rows } = await query<SoloOpsDocument>(
      `SELECT ${DOCUMENT_SELECT} FROM documents WHERE ${clause}
        ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.limit, q.offset],
    );
    res.json({
      items: rows,
      total: Number(countRows[0]?.total ?? 0),
      limit: q.limit,
      offset: q.offset,
    });
  }),
);

documentsRouter.get(
  '/:id',
  validate({ params: IdParam }),
  asyncRoute(async (req, res) => {
    const { id } = paramsOf(req, IdParam);
    const { rows } = await query<SoloOpsDocument>(
      `SELECT ${DOCUMENT_SELECT} FROM documents WHERE id = $1 AND user_id = $2`,
      [id, req.userId],
    );
    if (!rows[0]) throw notFound('document');
    res.json(rows[0]);
  }),
);

/**
 * POST /api/documents
 *
 * Upload arbitrary evidence -- a scanned FIRC, a vendor receipt -- into
 * 03_FIRC_and_Tax_Receipts. Content arrives base64 in JSON rather than as
 * multipart: it keeps one body parser and one validation path, and these are
 * single documents, not bulk media.
 */
documentsRouter.post(
  '/',
  validate({ body: DocumentUpload }),
  asyncRoute(async (req, res) => {
    const input = body(req, DocumentUpload);
    const content = Buffer.from(input.contentBase64, 'base64');
    if (content.length === 0) throw badRequest('contentBase64 decoded to zero bytes');
    if (content.length > config.DRIVE_MAX_UPLOAD_BYTES) {
      throw badRequest(
        `file is ${content.length} bytes; the limit is ${config.DRIVE_MAX_UPLOAD_BYTES}`,
      );
    }

    // Verify ownership before writing anything, so a foreign id cannot create
    // a row that points at someone else's record.
    if (input.deductionId) {
      const { rows } = await query(
        'SELECT 1 FROM deductions WHERE id = $1 AND user_id = $2',
        [input.deductionId, req.userId],
      );
      if (!rows[0]) throw notFound('deduction');
    }
    if (input.invoiceId) {
      const { rows } = await query('SELECT 1 FROM invoices WHERE id = $1 AND user_id = $2', [
        input.invoiceId,
        req.userId,
      ]);
      if (!rows[0]) throw notFound('invoice');
    }

    const doc = await storeDocument({
      userId: req.userId,
      kind: input.kind,
      filename: pdfFilename(input.filename.replace(/\.pdf$/i, '')),
      mimeType: input.mimeType,
      content,
      deductionId: input.deductionId ?? null,
      invoiceId: input.invoiceId ?? null,
    });

    // Keep the existing receipt_url column meaningful rather than leaving two
    // sources of truth for where a receipt lives.
    if (input.deductionId && doc.webViewLink) {
      await query('UPDATE deductions SET receipt_url = $2 WHERE id = $1', [
        input.deductionId,
        doc.webViewLink,
      ]);
    }
    res.status(201).json(doc);
  }),
);

// ---------------------------------------------------------------------------
// Drive connection
// ---------------------------------------------------------------------------

driveRouter.get(
  '/status',
  asyncRoute(async (req, res) => {
    const cred = await loadCredential(req.userId);
    const configured = isConfigured();
    const sharedDriveId = cred?.sharedDriveId ?? config.DRIVE_SHARED_DRIVE_ID ?? null;
    const connected =
      config.DRIVE_AUTH_MODE === 'service_account'
        ? configured && Boolean(sharedDriveId)
        : Boolean(cred?.refreshToken);

    const status: DriveStatus = {
      configured,
      connected,
      authMode: config.DRIVE_AUTH_MODE,
      googleEmail: cred?.googleEmail ?? null,
      sharedDriveId,
      scopes: cred?.scopes ?? [],
      connectedAt: cred?.connectedAt?.toISOString() ?? null,
      lastError: null,
      folders: await listFolders(req.userId),
      authUrl: null,
      warning: modeWarning(sharedDriveId),
    };
    res.json(status);
  }),
);

/**
 * GET /api/drive/auth/url
 *
 * Returns the Google consent URL rather than redirecting, so the browser
 * client decides when to navigate and the endpoint stays usable from curl.
 */
driveRouter.get(
  '/auth/url',
  asyncRoute(async (req, res) => {
    if (config.DRIVE_AUTH_MODE !== 'oauth') {
      throw badRequest(`DRIVE_AUTH_MODE is ${config.DRIVE_AUTH_MODE}; no consent flow applies`);
    }
    // The state value is bound to the acting user and checked on the way back.
    const state = randomUUID();
    await query(
      `INSERT INTO drive_credentials (user_id, auth_mode, last_error)
       VALUES ($1, 'oauth', $2)
       ON CONFLICT (user_id) DO UPDATE SET last_error = $2`,
      [req.userId, `pending_state:${state}`],
    );
    res.json({ url: authUrl(state), state });
  }),
);

const CallbackQuery = z.object({
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().optional(),
});

driveRouter.get(
  '/auth/callback',
  validate({ query: CallbackQuery }),
  asyncRoute(async (req, res) => {
    const q = queryOf(req, CallbackQuery);
    if (q.error) throw badRequest(`Google returned ${q.error}`);
    if (!q.code || !q.state) throw badRequest('code and state are required');

    const { rows } = await query<{ lastError: string | null }>(
      'SELECT last_error AS "lastError" FROM drive_credentials WHERE user_id = $1',
      [req.userId],
    );
    // Rejects a callback that this server did not initiate for this user.
    if (rows[0]?.lastError !== `pending_state:${q.state}`) {
      throw badRequest('state did not match a pending authorisation');
    }

    const token = await exchangeCode(q.code);
    if (!token.refreshToken) {
      throw badRequest(
        'Google returned no refresh token. Revoke SoloOps at ' +
          'myaccount.google.com/permissions and authorise again.',
      );
    }
    await saveOauthCredential(req.userId, token);
    logger.info({ email: token.email }, 'google drive connected');
    // A browser arriving from Google's consent screen goes back to the app;
    // API clients still get JSON.
    if (req.accepts(['json', 'html']) === 'html') {
      res.redirect(303, '/settings?drive=connected');
      return;
    }
    res.json({ connected: true, googleEmail: token.email });
  }),
);

driveRouter.delete(
  '/',
  asyncRoute(async (req, res) => {
    await disconnect(req.userId);
    // Documents are kept: the files still exist in Drive and their links stay
    // valid, so deleting the records would lose the only index of them.
    res.status(204).end();
  }),
);
