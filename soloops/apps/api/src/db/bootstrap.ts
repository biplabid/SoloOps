import { config } from '../config.ts';
import { logger } from '../lib/logger.ts';
import { query } from './pool.ts';

/**
 * Single-owner bootstrap for AUTH_MODE=dev.
 *
 * Every user-scoped table references users(id), and no migration seeds a
 * user, so the very first insert would fail its foreign key. The CV routes
 * also expect a default profile that no endpoint creates. Both are created
 * here idempotently on start-up. Failures are logged, not fatal: the API
 * should still come up (and report readiness) if the database is down.
 */
export async function ensureOwner(): Promise<void> {
  if (config.AUTH_MODE !== 'dev') return;
  try {
    await query(
      `INSERT INTO users (id, email, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO NOTHING`,
      [config.DEV_USER_ID, config.OWNER_EMAIL, config.OWNER_NAME],
    );
    await query(
      `INSERT INTO cv_profiles (user_id, name, email, is_default)
       SELECT $1, $2, $3, TRUE
        WHERE NOT EXISTS (SELECT 1 FROM cv_profiles WHERE user_id = $1)`,
      [config.DEV_USER_ID, config.OWNER_NAME, config.OWNER_EMAIL],
    );
    logger.info({ userId: config.DEV_USER_ID }, 'owner bootstrap ok');
  } catch (err) {
    logger.error({ err }, 'owner bootstrap failed; will retry on next start');
  }
}
