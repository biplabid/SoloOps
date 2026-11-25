import pg from 'pg';
import { config } from '../config.ts';
import { logger } from '../lib/logger.ts';

const { Pool, types } = pg;

// Return DATE as the literal YYYY-MM-DD string rather than a JS Date in the
// server's timezone - an invoice issued on the 1st must not drift to the 31st.
types.setTypeParser(types.builtins.DATE, (v) => v);
// NUMERIC -> string by default in node-postgres. Every money column in this
// schema is BIGINT minor units, and BIGINT also arrives as a string, so parse
// it to a number: JS integers are exact well past any plausible paise total.
types.setTypeParser(types.builtins.INT8, (v) => Number(v));

function poolConfig(): pg.PoolConfig {
  const base: pg.PoolConfig = {
    max: config.PG_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Cloud SQL closes idle server-side connections; keepalive avoids
    // handing a dead socket to a request.
    keepAlive: true,
    application_name: 'soloops-api',
  };

  if (config.DATABASE_URL) {
    return { ...base, connectionString: config.DATABASE_URL };
  }

  if (config.INSTANCE_CONNECTION_NAME) {
    // Unix-socket path used by Cloud Run / App Engine. No SSL: the socket is
    // already inside the sandbox and the proxy terminates TLS.
    return {
      ...base,
      host: `${config.DB_SOCKET_DIR}/${config.INSTANCE_CONNECTION_NAME}`,
      user: config.PGUSER,
      password: config.PGPASSWORD,
      database: config.PGDATABASE,
    };
  }

  return {
    ...base,
    host: config.PGHOST,
    port: config.PGPORT,
    user: config.PGUSER,
    password: config.PGPASSWORD,
    database: config.PGDATABASE,
    ssl: config.PGSSLMODE === 'disable' ? undefined : { rejectUnauthorized: false },
  };
}

export const pool = new Pool(poolConfig());

pool.on('error', (err) => {
  // An idle client erroring out must not take the process down.
  logger.error({ err }, 'postgres idle client error');
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function query<R extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: readonly unknown[],
): Promise<pg.QueryResult<R>> {
  const started = Date.now();
  try {
    return await pool.query<R>(text, params as unknown[]);
  } finally {
    const ms = Date.now() - started;
    if (ms > 500) logger.warn({ ms, sql: text.slice(0, 120) }, 'slow query');
  }
}

/** Run a unit of work in a transaction, rolling back on any throw. */
export async function withTransaction<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error({ err: rollbackErr }, 'rollback failed');
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function healthcheck(): Promise<{ ok: boolean; latencyMs: number }> {
  const started = Date.now();
  await pool.query('SELECT 1');
  return { ok: true, latencyMs: Date.now() - started };
}

export async function closePool(): Promise<void> {
  await pool.end();
}
