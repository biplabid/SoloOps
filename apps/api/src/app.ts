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
import { plannerRouter } from './routes/planner.ts';
import { taxRouter } from './routes/tax.ts';

export function createApp() {
  const app = express();

  // Cloud Run terminates TLS; trust its proxy so req.ip and protocol are right.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestId());
  app.use(
    helmet({
      // The API serves JSON only, so a restrictive CSP costs nothing.
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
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
  app.use('/api/jobs', jobsRouter);
  app.use('/api/cv', cvRouter);
  app.use('/api/planner', plannerRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/tax', taxRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/drive', driveRouter);

  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
