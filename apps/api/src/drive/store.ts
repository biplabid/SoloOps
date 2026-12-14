import { createHash } from 'node:crypto';
import { DRIVE_ROOT, DRIVE_FOLDERS, type DocumentKind, type SoloOpsDocument } from '@soloops/shared';
import { query } from '../db/pool.ts';
import { logger } from '../lib/logger.ts';
import { accessTokenFor, recordError } from './auth.ts';
import {
  DriveError,
  createFolder,
  findFolder,
  getFile,
  updateFile,
  uploadFile,
  type DriveFile,
} from './client.ts';

/**
 * Folder hierarchy, upload, and the Postgres record of both.
 *
 *   SoloOps/
 *     01_Tailored_CVs
 *     02_Invoices
 *     03_FIRC_and_Tax_Receipts
 *
 * The hierarchy is created on demand rather than by a setup step, so a fresh
 * connection needs no provisioning command and a folder a user deleted in
 * Drive repairs itself on the next upload.
 */

export const DOCUMENT_SELECT = `
  id, kind, invoice_id AS "invoiceId", tailor_run_id AS "tailorRunId",
  deduction_id AS "deductionId", filename, mime_type AS "mimeType",
  byte_size AS "byteSize", sha256,
  drive_file_id AS "driveFileId", drive_web_view_link AS "webViewLink",
  drive_folder_id AS "driveFolderId", drive_folder_path AS "driveFolderPath",
  state, error, attempts, uploaded_at AS "uploadedAt",
  created_at AS "createdAt", updated_at AS "updatedAt"
`;

export function sha256Of(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Resolve a folder path to a Drive id, creating the chain if needed.
 *
 * Cached per segment in `drive_folders`. The cache is checked against Drive
 * only when an upload later 404s, which is cheaper than verifying on every
 * call and self-healing in the one case that matters.
 */
async function resolveFolder(args: {
  userId: string;
  accessToken: string;
  sharedDriveId: string | null;
  path: string;
}): Promise<string> {
  const { rows } = await query<{ driveFolderId: string }>(
    'SELECT drive_folder_id AS "driveFolderId" FROM drive_folders WHERE user_id = $1 AND path = $2',
    [args.userId, args.path],
  );
  const cached = rows[0];
  if (cached) return cached.driveFolderId;

  let parentId: string | null = null;
  let walked = '';
  for (const segment of args.path.split('/')) {
    walked = walked ? `${walked}/${segment}` : segment;

    const { rows: hit } = await query<{ driveFolderId: string }>(
      'SELECT drive_folder_id AS "driveFolderId" FROM drive_folders WHERE user_id = $1 AND path = $2',
      [args.userId, walked],
    );
    if (hit[0]) {
      parentId = hit[0].driveFolderId;
      continue;
    }

    const existing = await findFolder({
      accessToken: args.accessToken,
      name: segment,
      parentId,
      sharedDriveId: args.sharedDriveId,
    });
    const folder: DriveFile =
      existing ??
      (await createFolder({
        accessToken: args.accessToken,
        name: segment,
        parentId,
        sharedDriveId: args.sharedDriveId,
      }));

    // ON CONFLICT: two uploads racing on a fresh connection both create the
    // hierarchy; the loser adopts the winner's id rather than erroring.
    await query(
      `INSERT INTO drive_folders (user_id, path, drive_folder_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, path) DO UPDATE SET drive_folder_id = EXCLUDED.drive_folder_id`,
      [args.userId, walked, folder.id],
    );
    parentId = folder.id;
  }

  if (!parentId) throw new Error(`could not resolve drive folder for path ${args.path}`);
  return parentId;
}

export function folderPathFor(kind: DocumentKind): string {
  return `${DRIVE_ROOT}/${DRIVE_FOLDERS[kind]}`;
}

/** Drop a cached folder id that Drive no longer recognises. */
async function forgetFolders(userId: string, path: string): Promise<void> {
  await query('DELETE FROM drive_folders WHERE user_id = $1 AND path LIKE $2', [
    userId,
    `${path.split('/')[0]}%`,
  ]);
}

export interface StoreArgs {
  userId: string;
  kind: DocumentKind;
  filename: string;
  mimeType: string;
  content: Buffer;
  invoiceId?: string | null;
  tailorRunId?: string | null;
  deductionId?: string | null;
}

/**
 * Upload (or re-upload) an artifact and record the result.
 *
 * The row is written before the network call, so a failed upload leaves a
 * `failed` row carrying the reason rather than nothing at all -- the one
 * behaviour that makes this layer debuggable after the fact.
 *
 * Re-storing an artifact that already has a Drive file updates that file in
 * place, keeping its webViewLink valid. If the bytes are identical to what
 * was stored, the upload is skipped entirely.
 */
export async function storeDocument(args: StoreArgs): Promise<SoloOpsDocument> {
  const digest = sha256Of(args.content);
  const path = folderPathFor(args.kind);

  const owner =
    args.invoiceId != null
      ? { column: 'invoice_id', value: args.invoiceId }
      : args.tailorRunId != null
        ? { column: 'tailor_run_id', value: args.tailorRunId }
        : args.deductionId != null
          ? { column: 'deduction_id', value: args.deductionId }
          : null;

  // Claim or create the row for this artifact.
  const existing = owner
    ? (
        await query<SoloOpsDocument>(
          `SELECT ${DOCUMENT_SELECT} FROM documents
            WHERE user_id = $1 AND kind = $2 AND ${owner.column} = $3`,
          [args.userId, args.kind, owner.value],
        )
      ).rows[0]
    : undefined;

  let row: SoloOpsDocument;
  if (existing) {
    if (
      existing.state === 'stored' &&
      existing.sha256 === digest &&
      existing.driveFileId &&
      existing.webViewLink
    ) {
      logger.debug({ documentId: existing.id }, 'drive upload skipped, bytes unchanged');
      return existing;
    }
    const { rows } = await query<SoloOpsDocument>(
      `UPDATE documents
          SET filename = $2, mime_type = $3, byte_size = $4, sha256 = $5,
              state = 'pending', error = NULL, attempts = attempts + 1
        WHERE id = $1
      RETURNING ${DOCUMENT_SELECT}`,
      [existing.id, args.filename, args.mimeType, args.content.length, digest],
    );
    row = rows[0]!;
  } else {
    const { rows } = await query<SoloOpsDocument>(
      `INSERT INTO documents
         (user_id, kind, invoice_id, tailor_run_id, deduction_id,
          filename, mime_type, byte_size, sha256, drive_folder_path, state, attempts)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', 1)
       RETURNING ${DOCUMENT_SELECT}`,
      [
        args.userId,
        args.kind,
        args.invoiceId ?? null,
        args.tailorRunId ?? null,
        args.deductionId ?? null,
        args.filename,
        args.mimeType,
        args.content.length,
        digest,
        path,
      ],
    );
    row = rows[0]!;
  }

  try {
    const { accessToken, sharedDriveId } = await accessTokenFor(args.userId);

    let folderId: string;
    let file;
    try {
      folderId = await resolveFolder({ userId: args.userId, accessToken, sharedDriveId, path });
      file = await putFile({ accessToken, folderId, row, args });
    } catch (err) {
      // A cached folder (or the file itself) was deleted in Drive. Clear the
      // cache and rebuild the hierarchy once before giving up.
      if (err instanceof DriveError && err.driveStatus === 404) {
        logger.warn({ path }, 'drive 404; clearing folder cache and retrying once');
        await forgetFolders(args.userId, path);
        folderId = await resolveFolder({ userId: args.userId, accessToken, sharedDriveId, path });
        file = await putFile({
          accessToken,
          folderId,
          row: { ...row, driveFileId: null },
          args,
        });
      } else {
        throw err;
      }
    }

    const { rows } = await query<SoloOpsDocument>(
      `UPDATE documents
          SET drive_file_id = $2, drive_web_view_link = $3, drive_folder_id = $4,
              drive_folder_path = $5, state = 'stored', error = NULL, uploaded_at = now()
        WHERE id = $1
      RETURNING ${DOCUMENT_SELECT}`,
      [
        row.id,
        file.id,
        file.webViewLink ?? driveLinkFor(file.id),
        folderId,
        path,
        ],
    );
    return rows[0]!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await query(`UPDATE documents SET state = 'failed', error = $2 WHERE id = $1`, [
      row.id,
      message.slice(0, 1000),
    ]);
    await recordError(args.userId, message).catch(() => {
      /* no credential row yet; the document error is the record that matters */
    });
    throw err;
  }
}

async function putFile(ctx: {
  accessToken: string;
  folderId: string;
  row: SoloOpsDocument;
  args: StoreArgs;
}) {
  const { accessToken, folderId, row, args } = ctx;
  if (row.driveFileId) {
    // Confirm it still exists before patching, so a file deleted in Drive
    // becomes a fresh upload rather than a hard 404.
    const current = await getFile({ accessToken, fileId: row.driveFileId });
    if (current) {
      return updateFile({
        accessToken,
        fileId: row.driveFileId,
        name: args.filename,
        mimeType: args.mimeType,
        content: args.content,
      });
    }
  }
  return uploadFile({
    accessToken,
    name: args.filename,
    parentId: folderId,
    mimeType: args.mimeType,
    content: args.content,
    sharedDriveId: null,
  });
}

/**
 * Drive normally returns webViewLink; this is the documented fallback shape
 * for the rare response that omits it, so a stored document always has a
 * usable link (the NOT NULL check on `stored` rows depends on it).
 */
function driveLinkFor(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}

export async function listFolders(
  userId: string,
): Promise<Array<{ path: string; driveFolderId: string }>> {
  const { rows } = await query<{ path: string; driveFolderId: string }>(
    `SELECT path, drive_folder_id AS "driveFolderId"
       FROM drive_folders WHERE user_id = $1 ORDER BY path`,
    [userId],
  );
  return rows;
}
