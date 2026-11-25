/**
 * Forward-only migration runner.
 *
 * Applies every db/migrations/*.sql not yet recorded in schema_migrations, in
 * filename order, each inside its own transaction. Files are hashed so an
 * already-applied migration that has been edited fails loudly instead of
 * silently diverging from the deployed schema.
 *
 *   npm run db:migrate --workspace @soloops/api
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, pool, withTransaction } from './pool.ts';
import { logger } from '../lib/logger.ts';

/**
 * Locates db/migrations. The relative depth differs between running from
 * source (src/db/migrate.ts) and running the bundle (dist/migrate.js), so try
 * both rather than hard-coding one and breaking the other. MIGRATIONS_DIR
 * overrides the search.
 */
function migrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return resolve(process.env.MIGRATIONS_DIR);
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', '..', 'db', 'migrations'), // src/db/ -> apps/api/db/
    join(here, '..', 'db', 'migrations'), // dist/ -> apps/api/db/
    join(process.cwd(), 'db', 'migrations'),
  ];
  const found = candidates.find((path) => existsSync(path));
  if (!found) {
    throw new Error(
      `could not locate db/migrations (tried ${candidates.join(', ')}). ` +
        'Set MIGRATIONS_DIR.',
    );
  }
  return found;
}

async function ensureTable(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      checksum    TEXT NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      duration_ms INTEGER NOT NULL
    )
  `);
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export async function migrate(): Promise<{ applied: string[]; skipped: number }> {
  await ensureTable();

  const dir = migrationsDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await pool.query<{ filename: string; checksum: string }>(
    'SELECT filename, checksum FROM schema_migrations',
  );
  const applied = new Map(rows.map((r) => [r.filename, r.checksum]));

  const newlyApplied: string[] = [];
  let skipped = 0;

  for (const filename of files) {
    const sql = await readFile(join(dir, filename), 'utf8');
    const checksum = sha256(sql);
    const previous = applied.get(filename);

    if (previous) {
      if (previous !== checksum) {
        throw new Error(
          `Migration ${filename} has changed since it was applied ` +
            `(recorded ${previous.slice(0, 12)}, now ${checksum.slice(0, 12)}). ` +
            'Migrations are immutable - add a new file instead.',
        );
      }
      skipped += 1;
      continue;
    }

    const started = Date.now();
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename, checksum, duration_ms) VALUES ($1,$2,$3)',
        [filename, checksum, Date.now() - started],
      );
    });
    logger.info({ filename, ms: Date.now() - started }, 'migration applied');
    newlyApplied.push(filename);
  }

  return { applied: newlyApplied, skipped };
}

/**
 * Entry point. This module is both an esbuild entry (dist/migrate.js) and the
 * tsx dev script, and in both cases it is the process entry - so comparing
 * paths is unnecessary, and gets the Windows separator wrong anyway.
 */
export async function runCli(): Promise<never> {
  try {
    const { applied, skipped } = await migrate();
    logger.info(
      { applied: applied.length, skipped, files: applied },
      applied.length ? 'migrations complete' : 'database already up to date',
    );
    await closePool();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'migration failed');
    await closePool().catch(() => {});
    process.exit(1);
  }
}

await runCli();
