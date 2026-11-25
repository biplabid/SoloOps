/**
 * Tests for the two pure engines: ATS keyword scoring and the tax computation.
 * These carry the logic that would be hardest to notice going wrong, and both
 * are dependency-free, so they run without a database.
 *
 *   npm test --workspace @soloops/api
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CvBlock } from '@soloops/shared';
import { analyse, blockRelevance, extractJdTerms, fitIndicators } from './ats.ts';
import {
  computeRegime,
  financialYearOf,
  financialYearRange,
  instalmentStatus,
} from './tax.ts';

const block = (over: Partial<CvBlock> = {}): CvBlock => ({
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'experience',
  title: 'Staff Platform Engineer',
  organisation: 'Northwind',
  startDate: '2022',
  endDate: 'present',
  bullets: ['Migrated 40 services to Kubernetes on Google Cloud.'],
  skills: ['TypeScript', 'Kubernetes', 'Postgres'],
  enabled: true,
  sortOrder: 0,
  ...over,
});

const JD =
  'We need a platform engineer strong in TypeScript, Kubernetes and Postgres. ' +
  'Experience with Google Cloud and Terraform required. TypeScript is essential. ' +
  'You will own distributed systems and 8+ years of experience is required.';

// --------------------------------------------------------------- ats ----

test('extractJdTerms keeps multi-word technologies intact', () => {
  const terms = extractJdTerms(JD).map((t) => t.term);
  assert.ok(terms.includes('google cloud'), 'should match the phrase, not two words');
  assert.ok(terms.includes('distributed systems'));
  // The phrase's words must not also appear as standalone weak terms.
  assert.ok(!terms.includes('cloud'));
});

test('extractJdTerms drops stopwords, bare numbers and generic filler', () => {
  const terms = extractJdTerms(JD).map((t) => t.term);
  for (const noise of ['the', 'and', 'with', 'required', 'experience', '8']) {
    assert.ok(!terms.includes(noise), `"${noise}" should be filtered out`);
  }
});

test('extractJdTerms ranks by frequency', () => {
  const terms = extractJdTerms(JD);
  // "typescript" appears twice, more than any other term.
  assert.equal(terms[0]?.term, 'typescript');
  assert.equal(terms[0]?.count, 2);
});

test('analyse marks skills-list terms matched and absent terms missing', () => {
  const result = analyse(JD, [block()]);
  const byKeyword = new Map(result.keywords.map((k) => [k.keyword, k]));

  assert.equal(byKeyword.get('typescript')?.status, 'matched');
  assert.equal(byKeyword.get('kubernetes')?.status, 'matched');
  // Terraform is in the JD but nowhere in the CV.
  assert.equal(byKeyword.get('terraform')?.status, 'missing');
  assert.ok(result.score > 0 && result.score < 100, `score was ${result.score}`);
});

test('analyse credits evidence back to the block it came from', () => {
  const result = analyse(JD, [block()]);
  const typescript = result.keywords.find((k) => k.keyword === 'typescript');
  assert.deepEqual(typescript?.evidenceBlockIds, [block().id]);
});

test('analyse ignores disabled blocks', () => {
  const enabled = analyse(JD, [block()]).score;
  const disabled = analyse(JD, [block({ enabled: false })]).score;
  assert.equal(disabled, 0, 'a disabled block must not contribute evidence');
  assert.ok(enabled > disabled);
});

test('injecting a keyword raises the score, which is what the chip promises', () => {
  const before = analyse(JD, [block()]);
  const after = analyse(JD, [block()], { injectKeywords: ['terraform'] });
  assert.ok(
    after.score > before.score,
    `expected the injected term to raise ${before.score}, got ${after.score}`,
  );
  assert.equal(
    after.keywords.find((k) => k.keyword === 'terraform')?.status,
    'matched',
  );
});

test('analyse is deterministic - the projected score must be reproducible', () => {
  const a = analyse(JD, [block()]);
  const b = analyse(JD, [block()]);
  assert.equal(a.score, b.score);
  assert.deepEqual(a.keywords, b.keywords);
});

test('analyse handles an empty JD without dividing by zero', () => {
  const result = analyse('', [block()]);
  assert.equal(result.score, 0);
  assert.deepEqual(result.keywords, []);
});

test('blockRelevance ranks a matching block above an unrelated one', () => {
  const relevant = blockRelevance(JD, block());
  const unrelated = blockRelevance(
    JD,
    block({ title: 'Barista', organisation: 'Cafe', bullets: ['Made coffee.'], skills: [] }),
  );
  assert.ok(relevant > unrelated, `${relevant} should exceed ${unrelated}`);
});

test('fitIndicators flags a seniority ask the CV does not evidence', () => {
  const jd = 'Seeking a Principal Engineer to lead the platform group. 10+ years required.';
  const junior = block({ title: 'Junior Developer', skills: [] });
  const indicators = fitIndicators(jd, [junior], analyse(jd, [junior]));
  const seniority = indicators.find((i) => i.label === 'Seniority signal');
  assert.equal(seniority?.verdict, 'partial');
});

// --------------------------------------------------------------- tax ----

/** FY 2026-27 new-regime slabs, in paise. Mirrors 002_tax_rules.sql. */
const NEW_REGIME = {
  regime: 'new' as const,
  standardDeductionInrMinor: 0,
  rebateLimitInrMinor: 120_000_000, // 12L
  slabs: [
    { upToInrMinor: 40_000_000, ratePct: 0 }, // 4L
    { upToInrMinor: 80_000_000, ratePct: 5 }, // 8L
    { upToInrMinor: 120_000_000, ratePct: 10 }, // 12L
    { upToInrMinor: 160_000_000, ratePct: 15 }, // 16L
    { upToInrMinor: 200_000_000, ratePct: 20 }, // 20L
    { upToInrMinor: 240_000_000, ratePct: 25 }, // 24L
    { upToInrMinor: null, ratePct: 30 },
  ],
  surchargeThresholds: [
    { aboveInrMinor: 500_000_000, ratePct: 10 },
    { aboveInrMinor: 1_000_000_000, ratePct: 15 },
  ],
  cessPct: 4,
};

test('computeRegime applies the rebate below the threshold', () => {
  // 10L taxable is under the 12L rebate limit, so liability is nil.
  const result = computeRegime(100_000_000, NEW_REGIME);
  assert.equal(result.totalTaxInrMinor, 0);
  assert.equal(result.effectiveRatePct, 0);
});

test('computeRegime taxes each slab on its own band, not the whole income', () => {
  // 16L: 0 on the first 4L, 5% on 4L, 10% on 4L, 15% on 4L
  //      = 0 + 20,000 + 40,000 + 60,000 = 1,20,000 rupees before cess.
  const result = computeRegime(160_000_000, NEW_REGIME);
  assert.equal(result.taxBeforeCessInrMinor, 12_000_000, 'slab tax should be 1.2L rupees');
  assert.equal(result.cessInrMinor, 480_000, '4% cess on 1.2L is 4,800 rupees');
  assert.equal(result.totalTaxInrMinor, 12_480_000);
});

test('computeRegime adds surcharge only above its threshold', () => {
  const under = computeRegime(400_000_000, NEW_REGIME); // 40L
  assert.equal(under.surchargeInrMinor, 0);

  const over = computeRegime(600_000_000, NEW_REGIME); // 60L, past the 50L threshold
  assert.ok(over.surchargeInrMinor > 0, 'surcharge should apply above 50L');
  assert.equal(
    over.surchargeInrMinor,
    Math.round(over.taxBeforeCessInrMinor * 0.1),
    'surcharge should be 10% of the slab tax',
  );
});

test('computeRegime returns integer paise - no fractional currency', () => {
  for (const income of [137_500_000, 211_111_100, 999_999_999]) {
    const result = computeRegime(income, NEW_REGIME);
    for (const [field, value] of Object.entries(result)) {
      if (field.endsWith('InrMinor')) {
        assert.ok(Number.isInteger(value), `${field} was ${value}`);
      }
    }
  }
});

test('computeRegime handles zero income', () => {
  const result = computeRegime(0, NEW_REGIME);
  assert.equal(result.totalTaxInrMinor, 0);
  assert.equal(result.effectiveRatePct, 0);
});

test('financialYearOf straddles the April boundary', () => {
  assert.equal(financialYearOf(new Date('2026-03-31T00:00:00Z')), '2025-26');
  assert.equal(financialYearOf(new Date('2026-04-01T00:00:00Z')), '2026-27');
  assert.equal(financialYearOf(new Date('2026-12-15T00:00:00Z')), '2026-27');
});

test('financialYearRange spans April to March', () => {
  assert.deepEqual(financialYearRange('2026-27'), {
    from: '2026-04-01',
    to: '2027-03-31',
  });
});

test('instalmentStatus distinguishes paid, due_soon, overdue and upcoming', () => {
  const today = new Date('2026-12-01T00:00:00Z');

  // Fully paid.
  assert.equal(instalmentStatus('2026-12-15', 1000, 1000, today).status, 'paid');
  // Short, 14 days out -> inside the 30-day warning window.
  assert.equal(instalmentStatus('2026-12-15', 1000, 0, today).status, 'due_soon');
  // Short and past the date.
  assert.equal(instalmentStatus('2026-09-15', 1000, 0, today).status, 'overdue');
  // Short but far out.
  assert.equal(instalmentStatus('2027-03-15', 1000, 0, today).status, 'upcoming');
});

test('instalmentStatus does not call a zero-liability instalment overdue', () => {
  // Income under the rebate limit means nothing is owed. A past-dated
  // instalment of zero must not read as overdue.
  const today = new Date('2026-12-01T00:00:00Z');
  assert.equal(instalmentStatus('2026-06-15', 0, 0, today).status, 'paid');
  assert.equal(instalmentStatus('2027-03-15', 0, 0, today).status, 'paid');
});

test('instalmentStatus treats an overpayment as settled', () => {
  const today = new Date('2026-12-01T00:00:00Z');
  assert.equal(instalmentStatus('2026-09-15', 1000, 2500, today).status, 'paid');
});

test('instalmentStatus reports the signed day count', () => {
  const today = new Date('2026-12-01T00:00:00Z');
  assert.equal(instalmentStatus('2026-12-15', 1000, 0, today).daysToDue, 14);
  assert.ok(instalmentStatus('2026-09-15', 1000, 0, today).daysToDue < 0);
});
