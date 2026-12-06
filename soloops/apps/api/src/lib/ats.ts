/**
 * Deterministic JD/CV keyword analysis.
 *
 * This runs on every /api/cv/tailor call, with or without an LLM. Keeping the
 * score deterministic matters: the Studio screen shows a projected score as the
 * user taps keyword chips, and that projection has to agree with the score the
 * next real call returns.
 */
import type { CvBlock, KeywordMatch } from '@soloops/shared';

/** Words that carry no signal about whether a CV fits a JD. */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'you', 'our', 'are', 'will', 'has', 'have', 'this', 'that',
  'from', 'your', 'who', 'all', 'can', 'not', 'but', 'any', 'may', 'was', 'were', 'they',
  'their', 'them', 'about', 'into', 'more', 'than', 'then', 'also', 'such', 'other',
  'work', 'working', 'role', 'team', 'teams', 'using', 'use', 'used', 'able', 'well',
  'years', 'year', 'experience', 'strong', 'good', 'great', 'excellent', 'knowledge',
  'skills', 'ability', 'required', 'preferred', 'plus', 'must', 'should', 'would',
  'including', 'etc', 'new', 'per', 'via', 'across', 'within', 'help', 'build', 'building',
  'looking', 'join', 'company', 'candidate', 'candidates', 'position', 'job', 'apply',
  'opportunity', 'benefits', 'salary', 'remote', 'hybrid', 'office', 'full', 'time',
]);

/**
 * Multi-word technologies that must be matched as a unit. Tokenising first
 * would turn "machine learning" into two low-value generic words.
 */
const PHRASES = [
  'machine learning', 'deep learning', 'data engineering', 'data pipeline',
  'distributed systems', 'event driven', 'message queue', 'ci cd', 'ci/cd',
  'infrastructure as code', 'site reliability', 'load balancing', 'unit testing',
  'integration testing', 'rest api', 'graphql api', 'design system', 'micro frontend',
  'google cloud', 'cloud run', 'cloud sql', 'cloud functions', 'app engine',
  'amazon web services', 'github actions', 'version control', 'code review',
  'technical lead', 'tech lead', 'product management', 'stakeholder management',
  'natural language processing', 'large language model', 'prompt engineering',
  'vector database', 'retrieval augmented generation',
];

/** Normalise punctuation that splits otherwise identical terms. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenise(text: string): string[] {
  return normalise(text)
    .split(' ')
    .map((t) => t.replace(/^[-.]+|[-.]+$/g, ''))
    .filter((t) => t.length >= 2 && t.length <= 40)
    .filter((t) => !STOPWORDS.has(t))
    // Drop bare numbers, keep things like "s3", "ec2", "http2".
    .filter((t) => !/^\d+$/.test(t));
}

/** Extracted JD term with its raw frequency. */
export type JdTerm = { term: string; count: number; isPhrase: boolean };

export function extractJdTerms(jdText: string, limit = 40): JdTerm[] {
  const norm = normalise(jdText);
  const counts = new Map<string, JdTerm>();

  for (const phrase of PHRASES) {
    // Count non-overlapping occurrences of the phrase.
    let from = 0;
    let n = 0;
    for (;;) {
      const at = norm.indexOf(phrase, from);
      if (at === -1) break;
      n += 1;
      from = at + phrase.length;
    }
    if (n > 0) counts.set(phrase, { term: phrase, count: n, isPhrase: true });
  }

  // Remove matched phrases before tokenising so their words are not
  // double-counted as weak single terms.
  let residual = norm;
  for (const { term, isPhrase } of counts.values()) {
    if (isPhrase) residual = residual.split(term).join(' ');
  }

  for (const token of tokenise(residual)) {
    const existing = counts.get(token);
    if (existing) existing.count += 1;
    else counts.set(token, { term: token, count: 1, isPhrase: false });
  }

  return [...counts.values()]
    // A repeated phrase outranks a repeated word at the same frequency.
    .sort((a, b) => b.count - a.count || Number(b.isPhrase) - Number(a.isPhrase))
    .slice(0, limit);
}

/** All text in a CV block that could evidence a skill. */
function blockHaystack(block: CvBlock): string {
  return normalise(
    [block.title, block.organisation ?? '', ...block.bullets, ...block.skills].join(' \n '),
  );
}

export type AtsAnalysis = {
  score: number;
  keywords: KeywordMatch[];
  matchedCount: number;
  missingCount: number;
};

/**
 * Scores the profile against the JD.
 *
 * A term is `matched` when it appears in an enabled block's skills list or
 * twice anywhere, `weak` when it appears once in prose only (present but not
 * evidenced), and `missing` otherwise. The score is the share of JD term
 * weight that is matched, with weak terms counting half.
 */
export function analyse(
  jdText: string,
  blocks: CvBlock[],
  opts: { injectKeywords?: string[] } = {},
): AtsAnalysis {
  const terms = extractJdTerms(jdText);
  if (terms.length === 0) {
    return { score: 0, keywords: [], matchedCount: 0, missingCount: 0 };
  }

  const maxCount = terms[0]?.count ?? 1;
  const enabled = blocks.filter((b) => b.enabled);
  const haystacks = enabled.map((b) => ({ id: b.id, text: blockHaystack(b), skills: b.skills.map(normalise) }));
  const injected = new Set((opts.injectKeywords ?? []).map(normalise));

  const keywords: KeywordMatch[] = terms.map(({ term, count }) => {
    const evidence: string[] = [];
    let occurrences = 0;
    let inSkillsList = false;

    for (const h of haystacks) {
      const hits = h.text.split(term).length - 1;
      if (hits > 0) {
        evidence.push(h.id);
        occurrences += hits;
        if (h.skills.some((s) => s === term || s.includes(term))) inSkillsList = true;
      }
    }

    // An injected keyword is treated as matched: that is exactly what the
    // chip's "+" action promises the user.
    const wasInjected = injected.has(term);
    const status: KeywordMatch['status'] =
      inSkillsList || occurrences >= 2 || wasInjected
        ? 'matched'
        : occurrences === 1
          ? 'weak'
          : 'missing';

    return {
      keyword: term,
      // Frequency relative to the most-repeated term, floored so a
      // single mention still carries some weight.
      weight: Math.max(0.15, Math.round((count / maxCount) * 100) / 100),
      status,
      evidenceBlockIds: evidence,
      occurrencesInJd: count,
    };
  });

  const totalWeight = keywords.reduce((n, k) => n + k.weight, 0);
  const earned = keywords.reduce(
    (n, k) => n + (k.status === 'matched' ? k.weight : k.status === 'weak' ? k.weight / 2 : 0),
    0,
  );

  return {
    score: Math.round((earned / totalWeight) * 100),
    keywords,
    matchedCount: keywords.filter((k) => k.status === 'matched').length,
    missingCount: keywords.filter((k) => k.status === 'missing').length,
  };
}

/** Relevance of one block to the JD, 0-1. Orders the tailored CV. */
export function blockRelevance(jdText: string, block: CvBlock): number {
  const terms = extractJdTerms(jdText, 30);
  if (terms.length === 0) return 0;
  const hay = blockHaystack(block);
  const total = terms.reduce((n, t) => n + t.count, 0);
  const hit = terms.reduce((n, t) => n + (hay.includes(t.term) ? t.count : 0), 0);
  return Math.round((hit / total) * 100) / 100;
}

/** The three coarse checks shown in the Studio "fit indicators" split. */
export function fitIndicators(
  jdText: string,
  blocks: CvBlock[],
  analysis: AtsAnalysis,
): Array<{ label: string; verdict: 'pass' | 'partial' | 'gap'; detail: string }> {
  const norm = normalise(jdText);

  // Seniority: does the JD ask for a level the CV demonstrates?
  const wantsLead = /\b(lead|principal|staff|head of|architect)\b/.test(norm);
  const showsLead = blocks.some((b) =>
    /\b(lead|principal|staff|head|architect|founder)\b/i.test(b.title),
  );

  // Years: compare the highest "N+ years" ask against spans in the CV.
  const askedYears = Math.max(
    0,
    ...[...norm.matchAll(/(\d{1,2})\s*\+?\s*years?/g)].map((m) => Number(m[1] ?? 0)),
  );

  const criticalMissing = analysis.keywords
    .filter((k) => k.status === 'missing' && k.weight >= 0.5)
    .map((k) => k.keyword);

  return [
    {
      label: 'Keyword coverage',
      verdict: analysis.score >= 85 ? 'pass' : analysis.score >= 70 ? 'partial' : 'gap',
      detail:
        criticalMissing.length > 0
          ? `Missing high-weight terms: ${criticalMissing.slice(0, 4).join(', ')}`
          : `${analysis.matchedCount} of ${analysis.keywords.length} JD terms evidenced`,
    },
    {
      label: 'Seniority signal',
      verdict: !wantsLead ? 'pass' : showsLead ? 'pass' : 'partial',
      detail: wantsLead
        ? showsLead
          ? 'JD asks for a lead/principal level and the CV shows it'
          : 'JD asks for a lead/principal level; no matching title in the CV'
        : 'No explicit seniority requirement detected',
    },
    {
      label: 'Stated experience',
      verdict: askedYears === 0 ? 'pass' : askedYears <= 8 ? 'partial' : 'gap',
      detail:
        askedYears === 0
          ? 'No explicit years-of-experience requirement'
          : `JD asks for ${askedYears}+ years - confirm the CV makes this explicit`,
    },
  ];
}
