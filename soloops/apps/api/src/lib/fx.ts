/**
 * FX rates for the dual-currency header pill and for pinning an invoice's
 * INR equivalent at issue.
 *
 * Rates are cached in the fx_rates table. A cached row older than the TTL
 * triggers a refetch, but a failed fetch returns the stale row marked
 * `stale: true` rather than erroring: an invoice must still be creatable when
 * the rate provider is down.
 */
import type { Currency, FxRate } from '@soloops/shared';
import { config } from '../config.ts';
import { query } from '../db/pool.ts';
import { upstreamUnavailable } from './errors.ts';
import { logger } from './logger.ts';

type CachedRate = { rate: number; asOf: string; source: string };

async function readCache(base: string, quote: string): Promise<CachedRate | null> {
  const { rows } = await query<CachedRate>(
    `SELECT rate::float AS rate, as_of AS "asOf", source
       FROM fx_rates WHERE base = $1 AND quote = $2
      ORDER BY as_of DESC LIMIT 1`,
    [base, quote],
  );
  return rows[0] ?? null;
}

async function fetchLive(base: string, quote: string): Promise<CachedRate | null> {
  const url = `${config.FX_API_URL}?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      logger.warn({ status: res.status, base, quote }, 'fx: provider returned non-200');
      return null;
    }
    const data = (await res.json()) as { rates?: Record<string, number>; date?: string };
    const rate = data.rates?.[quote];
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      logger.warn({ base, quote }, 'fx: provider payload had no usable rate');
      return null;
    }
    const asOf = new Date(data.date ? `${data.date}T00:00:00Z` : Date.now()).toISOString();
    await query(
      `INSERT INTO fx_rates (base, quote, rate, as_of, source)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (base, quote, as_of) DO UPDATE SET rate = EXCLUDED.rate`,
      [base, quote, rate, asOf, config.FX_API_URL],
    );
    return { rate, asOf, source: config.FX_API_URL };
  } catch (err) {
    logger.warn({ err, base, quote }, 'fx: live fetch failed');
    return null;
  }
}

export async function latestFxRate(base: string, quote: string): Promise<FxRate> {
  const b = base.toUpperCase();
  const q = quote.toUpperCase();

  if (b === q) {
    return {
      base: b as Currency,
      quote: q as Currency,
      rate: 1,
      asOf: new Date().toISOString(),
      source: 'identity',
      stale: false,
    };
  }

  const cached = await readCache(b, q);
  const ttlMs = config.FX_CACHE_TTL_SECONDS * 1000;
  const fresh = cached && Date.now() - Date.parse(cached.asOf) < ttlMs;

  if (fresh && cached) {
    return { base: b as Currency, quote: q as Currency, ...cached, stale: false };
  }

  const live = await fetchLive(b, q);
  if (live) {
    return { base: b as Currency, quote: q as Currency, ...live, stale: false };
  }

  if (cached) {
    // Serve the stale rate and say so, rather than failing the caller.
    return { base: b as Currency, quote: q as Currency, ...cached, stale: true };
  }

  // No cache and no provider: refuse to invent a rate.
  throw upstreamUnavailable(`no FX rate available for ${b}/${q}`);
}
