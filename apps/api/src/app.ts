import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config.ts';
import { healthcheck } from './db/pool.ts';
import { logger } from './lib/logger.ts';
import { asyncRoute, auth, errorHandler, notFoundHandler, requestId } from './middleware/index.ts';
import { cvRouter } from './routes/cv.ts';
import { documentsRouter, driveRouter } from './routes/documents.ts';
import { invoicesRouter } from './routes/invoices.ts';
import { jobsRouter } from './routes/jobs.ts';
import { meRouter } from './routes/me.ts';
import { plannerRouter } from './routes/planner.ts';
import { taxRouter } from './routes/tax.ts';

/**
 * The built web client, copied to /app/web by the Dockerfile and therefore
 * one level up from dist/. Absent when the API runs on its own (npm run dev,
 * or an API-only image), in which case every static concern below is skipped
 * and the server behaves exactly as it did before.
 */
const webRoot = resolve(import.meta.dirname, '../web');
const serveWeb = existsSync(join(webRoot, 'index.html'));

export function createApp() {
  const app = express();

  // Cloud Run terminates TLS; trust its proxy so req.ip and protocol are right.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestId());
  app.use(
    helmet({
      // Serving JSON alone, a deny-all CSP costs nothing. Once the SPA is in
      // the same origin that policy would block its own bundle, so it widens
      // to exactly what the client loads: its scripts, Google Fonts, inline
      // styles (Tailwind injects them) and same-origin XHR.
      contentSecurityPolicy: {
        directives: serveWeb
          ? {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'"],
              objectSrc: ["'none'"],
              // 'self', not 'none': the SPA frames its own Field Manual
              // (/manual/) on the /guide screen. Other origins still cannot.
              frameAncestors: ["'self'"],
            }
          : { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        // Same-origin and server-to-server calls arrive without an Origin.
        if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
        callback(new Error(`origin ${origin} is not allowed`));
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-SoloOps-User', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 86_400,
    }),
  );
  // A CV file arrives base64-encoded in JSON (8 MB file -> ~11 MB body).
  // Mounted first so the 1 MB parser below sees an already-parsed body and
  // skips it; every other route keeps the tighter limit.
  app.use('/api/cv/import', express.json({ limit: '12mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      // Health checks every few seconds would drown the log.
      autoLogging: { ignore: (req) => req.url === '/api/health' || req.url === '/api/health/ready' },
      serializers: {
        /**
         * Strip credentials out of the logged URL.
         *
         * The OAuth callback arrives as
         * `/api/drive/auth/callback?code=4/0A...&state=...`, and logging the
         * request line verbatim writes a live authorisation code to the log
         * -- which, once logs ship to Cloud Logging, persists far longer than
         * the code itself and is exchangeable by anyone who can read them.
         * Short-lived and single-use is not a reason to store a credential.
         */
        req(req: { url?: string; query?: Record<string, unknown> }) {
          // Both the request line and the parsed query object are logged, so
          // redacting one alone leaves the credential in plain sight.
          const SENSITIVE = ['code', 'id_token', 'access_token', 'refresh_token'];
          const [path, qs] = (req.url ?? '').split('?');
          const inUrl = qs ? new URLSearchParams(qs) : null;
          const present = SENSITIVE.filter(
            (k) => inUrl?.has(k) || (req.query && k in req.query),
          );
          if (present.length === 0) return req;

          for (const key of present) if (inUrl?.has(key)) inUrl.set(key, '[redacted]');
          const query = req.query ? { ...req.query } : undefined;
          if (query) for (const key of present) if (key in query) query[key] = '[redacted]';

          return { ...req, url: inUrl ? `${path}?${inUrl.toString()}` : req.url, query };
        },
      },
    }),
  );

  // Liveness: process is up. Must not touch the database.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'soloops-api', env: config.NODE_ENV });
  });

  // Readiness: the database is reachable.
  app.get(
    '/api/health/ready',
    asyncRoute(async (_req, res) => {
      try {
        const db = await healthcheck();
        res.json({ status: 'ready', db });
      } catch (err) {
        logger.error({ err }, 'readiness check failed');
        res.status(503).json({ status: 'unavailable', db: { ok: false } });
      }
    }),
  );

  // Everything below is user-scoped.
  app.use('/api', auth());
  app.use('/api/me', meRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/cv', cvRouter);
  app.use('/api/planner', plannerRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/tax', taxRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/drive', driveRouter);

  if (serveWeb) {
    // Vite fingerprints everything under /assets, so those are immutable.
    // Everything else keeps a stable name across deploys (index.html, the
    // Field Manual under /manual/, brand icons) and must revalidate, or an
    // updated file would be served stale for a year.
    const fingerprinted = join(webRoot, 'assets');
    app.use(
      express.static(webRoot, {
        index: false,
        setHeaders(res, filePath) {
          res.setHeader(
            'Cache-Control',
            filePath.startsWith(fingerprinted)
              ? 'public, max-age=31536000, immutable'
              : 'no-cache',
          );
        },
      }),
    );

    // Client-side routing: any GET that is not an API call and did not match
    // a file is a deep link (/pipeline, /tax, ...) and gets the shell. Scoped
    // to GET so a mistyped POST still returns a JSON 404 rather than HTML.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.sendFile(join(webRoot, 'index.html'));
    });
  }

  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
