import { createApp } from './app.ts';
import { config } from './config.ts';
import { ensureOwner } from './db/bootstrap.ts';
import { closePool } from './db/pool.ts';
import { logger } from './lib/logger.ts';

const app = createApp();

const server = app.listen(config.PORT, () => {
  logger.info(
    {
      port: config.PORT,
      env: config.NODE_ENV,
      authMode: config.AUTH_MODE,
      cloudSql: config.INSTANCE_CONNECTION_NAME ?? '(tcp)',
      cvTailorModel: config.ANTHROPIC_API_KEY ? config.CV_TAILOR_MODEL : '(heuristics only)',
    },
    'soloops-api listening',
  );
  void ensureOwner();
});

// Cloud Run sends SIGTERM and allows a grace period; finish in-flight requests
// and close the pool so Postgres does not accumulate dead connections.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');

  const forced = setTimeout(() => {
    logger.error('graceful shutdown timed out, exiting');
    process.exit(1);
  }, 10_000);
  forced.unref();

  server.close(async (err) => {
    if (err) logger.error({ err }, 'error closing server');
    try {
      await closePool();
    } catch (poolErr) {
      logger.error({ err: poolErr }, 'error closing pool');
    }
    clearTimeout(forced);
    process.exit(err ? 1 : 0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled promise rejection');
});
process.on('uncaughtException', (err) => {
  // State is unknown after this; log and let the platform restart us.
  logger.fatal({ err }, 'uncaught exception');
  void shutdown('uncaughtException');
});
