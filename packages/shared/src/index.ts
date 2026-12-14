export * from './common.js';
export * from './jobs.js';
export * from './cv.js';
export * from './planner.js';
export * from './invoices.js';
export * from './tax.js';
export * from './documents.js';

/** Route prefixes the API exposes, mirrored by the web client. */
export const API_ROUTES = {
  jobs: '/api/jobs',
  cvTailor: '/api/cv/tailor',
  cv: '/api/cv',
  planner: '/api/planner',
  invoices: '/api/invoices',
  tax: '/api/tax',
  documents: '/api/documents',
  drive: '/api/drive',
  health: '/api/health',
  me: '/api/me',
} as const;
