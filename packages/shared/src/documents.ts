import { z } from 'zod';
import { IsoDateTime, Paging, Uuid, pageOf } from './common.js';

/**
 * Document & artifact storage layer.
 *
 * Generated PDFs and uploaded evidence live in Google Drive; Postgres keeps
 * the pointer. Every document reports `driveFileId` and `webViewLink`, which
 * is what makes an artifact shareable without proxying bytes through the API.
 */

export const DocumentKind = z.enum([
  'tailored_cv',
  'invoice',
  'firc',
  'tax_receipt',
  'other',
]);
export type DocumentKind = z.infer<typeof DocumentKind>;

export const DocumentState = z.enum(['pending', 'stored', 'failed']);
export type DocumentState = z.infer<typeof DocumentState>;

/** The folder each kind is filed under, relative to the SoloOps root. */
export const DRIVE_ROOT = 'SoloOps';
export const DRIVE_FOLDERS: Record<DocumentKind, string> = {
  tailored_cv: '01_Tailored_CVs',
  invoice: '02_Invoices',
  firc: '03_FIRC_and_Tax_Receipts',
  tax_receipt: '03_FIRC_and_Tax_Receipts',
  other: '03_FIRC_and_Tax_Receipts',
};

/** Full Drive path for a kind, e.g. "SoloOps/02_Invoices". */
export function drivePathFor(kind: DocumentKind): string {
  return `${DRIVE_ROOT}/${DRIVE_FOLDERS[kind]}`;
}

export const SoloOpsDocument = z.object({
  id: Uuid,
  kind: DocumentKind,
  invoiceId: Uuid.nullable(),
  tailorRunId: Uuid.nullable(),
  deductionId: Uuid.nullable(),
  filename: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int().min(0),
  sha256: z.string().length(64),
  driveFileId: z.string().nullable(),
  webViewLink: z.string().nullable(),
  driveFolderId: z.string().nullable(),
  driveFolderPath: z.string().nullable(),
  state: DocumentState,
  error: z.string().nullable(),
  attempts: z.number().int(),
  uploadedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type SoloOpsDocument = z.infer<typeof SoloOpsDocument>;

export const DocumentListQuery = Paging.extend({
  kind: DocumentKind.optional(),
  state: DocumentState.optional(),
  invoiceId: Uuid.optional(),
  tailorRunId: Uuid.optional(),
  deductionId: Uuid.optional(),
});
export type DocumentListQuery = z.infer<typeof DocumentListQuery>;

export const DocumentList = pageOf(SoloOpsDocument);
export type DocumentList = z.infer<typeof DocumentList>;

export const DriveAuthMode = z.enum(['oauth', 'service_account']);
export type DriveAuthMode = z.infer<typeof DriveAuthMode>;

/**
 * GET /api/drive/status
 *
 * `configured` is about the server (client id / key present); `connected` is
 * about this user (a usable credential on file). Both are needed, and they
 * fail for different reasons, so they are reported separately.
 */
export const DriveStatus = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  authMode: DriveAuthMode,
  googleEmail: z.string().nullable(),
  sharedDriveId: z.string().nullable(),
  scopes: z.array(z.string()),
  connectedAt: IsoDateTime.nullable(),
  lastError: z.string().nullable(),
  /** Resolved folder ids, once the hierarchy has been created. */
  folders: z.array(z.object({ path: z.string(), driveFolderId: z.string() })),
  /** Present when not connected and authMode is 'oauth'. */
  authUrl: z.string().nullable(),
  /** Why a service-account setup cannot work, when that applies. */
  warning: z.string().nullable(),
});
export type DriveStatus = z.infer<typeof DriveStatus>;

/** POST /api/documents - register and upload an arbitrary receipt. */
export const DocumentUpload = z.object({
  kind: DocumentKind.default('tax_receipt'),
  filename: z.string().min(1).max(260),
  mimeType: z.string().min(1).max(120).default('application/pdf'),
  /** Base64 file contents. Capped by the route's body limit. */
  contentBase64: z.string().min(1),
  deductionId: Uuid.optional(),
  invoiceId: Uuid.optional(),
});
export type DocumentUpload = z.infer<typeof DocumentUpload>;
