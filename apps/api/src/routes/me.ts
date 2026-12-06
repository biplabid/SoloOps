import { Router } from 'express';
import type { Me } from '@soloops/shared';
import { query } from '../db/pool.ts';
import { config } from '../config.ts';
import { asyncRoute } from '../middleware/index.ts';

export const meRouter = Router();

/**
 * The Google account IAP signed in, if this request came through IAP.
 *
 * IAP sets `x-goog-authenticated-user-email` as `accounts.google.com:<email>`
 * on every request it lets through, and drops any value a client sends. It is
 * used here for display only -- data access is still keyed by req.userId --
 * so a spoofed header off-IAP (local dev) can at worst mislabel the menu.
 */
function iapEmail(header: string | undefined): string | null {
  if (!header) return null;
  const email = header.slice(header.indexOf(':') + 1).trim();
  return email.includes('@') ? email : null;
}

/** GET /api/me - who is signed in, for the header's user menu. */
meRouter.get(
  '/',
  asyncRoute(async (req, res) => {
    const { rows } = await query<{
      email: string;
      displayName: string;
      timezone: string;
      homeCurrency: string;
      billingCurrency: string;
    }>(
      `SELECT email, display_name AS "displayName", timezone,
              home_currency AS "homeCurrency", billing_currency AS "billingCurrency"
         FROM users WHERE id = $1`,
      [req.userId],
    );
    const user = rows[0];
    const signedIn = iapEmail(req.header('x-goog-authenticated-user-email'));

    const me: Me = {
      // Prefer the configured owner name: the seeded users row holds a
      // placeholder, and OWNER_NAME is what the deployment was set up with.
      name: config.OWNER_NAME ?? user?.displayName ?? signedIn ?? 'You',
      email: signedIn ?? config.OWNER_EMAIL ?? user?.email ?? null,
      signedInVia: signedIn ? 'google_iap' : 'none',
      timezone: user?.timezone ?? null,
      homeCurrency: user?.homeCurrency ?? null,
      billingCurrency: user?.billingCurrency ?? null,
    };
    res.json(me);
  }),
);
