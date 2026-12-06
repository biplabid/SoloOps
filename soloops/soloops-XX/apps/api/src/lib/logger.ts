import { createRequire } from 'node:module';
import { pino } from 'pino';
import { config } from '../config.ts';

/**
 * Pretty-print logs when a human is watching, and never at the cost of the
 * process starting.
 *
 * A pino transport runs in a worker thread, and pino resolves its own worker
 * shim relative to its on-disk package. In the esbuild bundle that path points
 * at `dist/lib/worker.js`, which does not exist -- the worker throws
 * MODULE_NOT_FOUND on a thread with no handler and the process exits with
 * status 0 and no output, so a bundled dev-mode server simply vanishes. Hence
 * two independent guards:
 *
 *   - SOLOOPS_BUNDLED is defined by build.mjs, so the bundle never attempts a
 *     transport. Only `npm run dev` (tsx, from source) gets coloured output.
 *   - pino-pretty is resolved to an absolute path, because a bare specifier
 *     also fails to resolve from a bundle, and a failure to find it degrades
 *     to plain JSON instead of taking the server down for the sake of colour.
 */
function prettyTransport() {
  if (config.isProd || process.env.SOLOOPS_BUNDLED === '1') return undefined;
  try {
    const require = createRequire(import.meta.url);
    return {
      target: require.resolve('pino-pretty'),
      options: { colorize: true, translateTime: 'HH:MM:ss' },
    };
  } catch {
    return undefined;
  }
}

export const logger = pino({
  level: config.LOG_LEVEL,
  // Cloud Logging reads `severity`; pino's default is `level` as a number.
  formatters: {
    level(label) {
      const map: Record<string, string> = {
        trace: 'DEBUG',
        debug: 'DEBUG',
        info: 'INFO',
        warn: 'WARNING',
        error: 'ERROR',
        fatal: 'CRITICAL',
      };
      return { severity: map[label] ?? 'DEFAULT', level: label };
    },
  },
  // Never let a stray token or address reach the log sink.
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-soloops-user"]',
      '*.password',
      '*.apiKey',
      '*.contactEmail',
      '*.email',
    ],
    censor: '[redacted]',
  },
  base: { service: 'soloops-api' },
  transport: prettyTransport(),
});
