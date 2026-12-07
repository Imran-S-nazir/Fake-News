import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const KEYS = ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'GEMINI_SEARCH_GROUNDING', 'INDIA_FACTCHECK_SEARCH'];
for (const k of KEYS) delete process.env[k];
process.env.WEB_SEARCH_TIMEOUT_MS = '300';
process.env.GEMINI_TIMEOUT_MS = '500';
process.env.GEMINI_TOTAL_TIMEOUT_MS = '1500';

const fc = await import('../factCheckers');
const ws = await import('../webSearch');
const { verifyWithRAGAndGemini, setGeminiClientForTesting, labelFactChecker } = await import('../geminiService');

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Tavily answers differently for the general search and the site-restricted fact-checker search. */
let tavilyBodies: any[] = [];
function stubTavily(general: any, factCheckers: any, factCheck?: any) {
  tavilyBodies = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.startsWith('https://api.tavily.com/')) {
      const body = JSON.parse(String(init?.body || '{}'));
      tavilyBodies.push(body);
      const answer = body.include_domains ? factCheckers : general;
      return typeof answer === 'number' ? json({ error: 'x' }, answer) : json(answer);
    }
    if (url.startsWith('https://factchecktools.googleapis.com/')) return json(factCheck || { claims: [] });
    return realFetch(input, init);
  }) as typeof fetch;
}

const GENERAL = {
  results: [
    { title: 'News report', url: 'https://www.ndtv.com/india-news/banks-open', content: 'Banks remain open.' },
    { title: 'Reuters FC', url: 'https://www.reuters.com/fact-check/banks-india-2026', content: 'Reuters fact check.' },
  ],
};
const FACT_CHECKER_SITES = {
  results: [
    { title: 'Viral message about 10-day bank closure is fake', url: 'https://www.altnews.in/viral-bank-closure-fake/', content: 'Alt News found the message is fake.', published_date: '2026-11-30' },
    { title: 'Not a fact-checker', url: 'https://randomblog.example.com/banks', content: 'should be filtered out' },
  ],
};

beforeEach(() => ws.resetSearchPausesForTesting());
afterEach(() => {
  globalThis.fetch = realFetch;
  setGeminiClientForTesting(null);
  for (const k of KEYS) delete process.env[k];
});

describe('fact-checker list', () => {
  test('matches dedicated sites, subdomains and fact-check sections only', () => {
    assert.equal(fc.matchFactChecker('https://www.altnews.in/some-story/')?.name, 'Alt News');
    assert.equal(fc.matchFactChecker('https://hindi.boomlive.in/fake-news/x')?.name, 'BOOM');
    assert.equal(fc.matchFactChecker('https://www.indiatoday.in/fact-check/story/viral-video-123')?.name, 'India Today Fact Check');
    assert.equal(fc.matchFactChecker('https://www.indiatoday.in/fact-check')?.name, 'India Today Fact Check');
    assert.equal(fc.matchFactChecker('https://www.indiatoday.in/india/story/politics-123'), null, 'ordinary news on the same site');
    assert.equal(fc.matchFactChecker('https://www.indiatoday.in/fact-checker-jobs'), null, 'path prefix must be a whole segment');
    assert.equal(fc.matchFactChecker('https://www.reuters.com/fact-check/x')?.region, 'global');
  });

  test('lookalike domains and non-web URLs are not fact-checkers', () => {
    assert.equal(fc.matchFactChecker('https://notaltnews.in/x'), null);
    assert.equal(fc.matchFactChecker('https://altnews.in.evil.example/x'), null);
    assert.equal(fc.matchFactChecker('javascript:alert(1)'), null);
    assert.equal(fc.matchFactChecker('not a url'), null);
  });

  test('the site-restricted search uses only dedicated fact-checking sites', () => {
    const domains = fc.searchableFactCheckerDomains();
    for (const d of ['altnews.in', 'boomlive.in', 'factly.in', 'vishvasnews.com', 'newschecker.in', 'pib.gov.in']) assert.ok(domains.includes(d), d);
    for (const d of ['indiatoday.in', 'reuters.com', 'thequint.com']) assert.ok(!domains.includes(d), `${d} would return ordinary news`);
  });
});

describe('fact-checker search', () => {
  test('runs with Tavily by default; INDIA_FACTCHECK_SEARCH=off or Brave-only turns it off', () => {
    process.env.TAVILY_API_KEY = 'k';
    assert.deepEqual(ws.configuredSearchProviders(), ['tavily', 'fact-checkers']);
    process.env.INDIA_FACTCHECK_SEARCH = 'off';
    assert.deepEqual(ws.configuredSearchProviders(), ['tavily']);
    delete process.env.INDIA_FACTCHECK_SEARCH;
    delete process.env.TAVILY_API_KEY;
    process.env.BRAVE_SEARCH_API_KEY = 'b';
    assert.deepEqual(ws.configuredSearchProviders(), ['brave']);
  });

  test('sends a site-restricted query, drops non-fact-checker results, names the organisation, ranks fact-checkers first', async () => {
    process.env.TAVILY_API_KEY = 'k';
    stubTavily(GENERAL, FACT_CHECKER_SITES);
    const out = await ws.searchWebEvidence('banks closed for 10 days');

    assert.equal(tavilyBodies.length, 2);
    const restricted = tavilyBodies.find((b) => b.include_domains)!;
    assert.equal(restricted.query, 'banks closed for 10 days');
    assert.ok(restricted.include_domains.includes('altnews.in'));
    assert.ok(!tavilyBodies.find((b) => !b.include_domains)!.include_domains, 'general search is unrestricted');

    assert.deepEqual(
      out.results.map((r) => [r.publisher, r.factChecker ?? null]),
      [
        ['Alt News', 'Alt News'], // Indian fact-checker first
        ['Reuters Fact Check', 'Reuters Fact Check'], // then international fact-checker (found by the general search)
        ['ndtv.com', null], // then general news
      ],
    );
    assert.ok(!out.results.some((r) => r.url.includes('randomblog')));
    assert.deepEqual(out.providers.sort(), ['fact-checkers', 'tavily']);
  });

  test('published fact-checks with ratings still come before fact-checker articles', () => {
    const ranked = ws.rankEvidence([
      { kind: 'web', provider: 'tavily', title: 'n', url: 'https://ndtv.com/a', publisher: 'ndtv.com', snippet: '' },
      { kind: 'web', provider: 'fact-checkers', title: 'a', url: 'https://altnews.in/a', publisher: 'Alt News', snippet: '', factChecker: 'Alt News', factCheckerRegion: 'IN' },
      { kind: 'fact-check', provider: 'google-factcheck', title: 'f', url: 'https://factly.in/f', publisher: 'Factly', snippet: '', rating: 'False' },
    ]);
    assert.deepEqual(ranked.map((r) => r.publisher), ['Factly', 'Alt News', 'ndtv.com']);
  });

  test('a Tavily quota error pauses both Tavily searches', async () => {
    process.env.TAVILY_API_KEY = 'k';
    stubTavily(429, FACT_CHECKER_SITES);
    await ws.searchWebEvidence('first query');
    const callsAfterFirst = tavilyBodies.length;
    const second = await ws.searchWebEvidence('second query');
    assert.equal(tavilyBodies.length, callsAfterFirst, 'no Tavily calls while paused');
    assert.deepEqual(second.failed.sort(), ['fact-checkers', 'tavily']);
  });

  test('a failed fact-checker search does not hide the general results', async () => {
    process.env.TAVILY_API_KEY = 'k';
    stubTavily(GENERAL, 500);
    const out = await ws.searchWebEvidence('banks closed');
    assert.equal(out.results.length, 2);
    assert.deepEqual(out.failed, ['fact-checkers']);
  });
});

describe('fact-checkers in verification', () => {
  let prompts: string[] = [];
  const fakeGemini = (data: any) =>
    ({
      models: {
        generateContent: async (req: any) => {
          prompts.push(req.contents[0].parts.find((p: any) => p.text)?.text || '');
          return { text: JSON.stringify(data), candidates: [] };
        },
      },
    }) as any;
  beforeEach(() => (prompts = []));

  test('the prompt tags fact-checker items and asks for same-claim and date checks; evidence is labelled by code', async () => {
    process.env.GEMINI_API_KEY = 'g';
    process.env.TAVILY_API_KEY = 'k';
    stubTavily(GENERAL, FACT_CHECKER_SITES);
    setGeminiClientForTesting(
      fakeGemini({
        verdict: 'LIKELY FALSE',
        confidence: 'HIGH',
        claim: 'Banks closed for 10 days',
        summary: 'Alt News found the message is fake.',
        contradicting_evidence: [
          // The model calls it a secondary source with a bare hostname; code corrects both
          { title: 'Fake', publisher: 'altnews.in', url: 'https://www.altnews.in/viral-bank-closure-fake/', finding: 'Fake', stance: 'CONTRADICTING', sourceTier: 'TIER_3_SECONDARY' },
          { title: 'News', publisher: 'NDTV', url: 'https://www.ndtv.com/india-news/banks-open', finding: 'Open', stance: 'CONTRADICTING', sourceTier: 'TIER_3_SECONDARY' },
        ],
      }),
    );
    const r = await verifyWithRAGAndGemini('All banks will be closed for 10 days from Monday', 'text');

    assert.match(prompts[0], /"factChecker":"Alt News \(IN\)"/);
    assert.match(prompts[0], /8\. FACT-CHECKERS:.*same claim.*date/s);
    // Alt News is listed before the general news result in the prompt
    assert.ok(prompts[0].indexOf('altnews.in') < prompts[0].indexOf('ndtv.com'));

    const alt = r.contradicting_evidence.find((e) => e.url.includes('altnews'))!;
    assert.equal(alt.sourceTier, 'TIER_2_REPUTABLE_FACTCHECK');
    assert.equal(alt.publisher, 'Alt News');
    assert.equal(alt.factChecker, 'Alt News');
    assert.equal(alt.factCheckerRegion, 'IN');
    const ndtv = r.contradicting_evidence.find((e) => e.url.includes('ndtv'))!;
    assert.equal(ndtv.factChecker, undefined);
    assert.equal(ndtv.sourceTier, 'TIER_3_SECONDARY');
  });

  test('no fact-checker results -> no fact-checker rule in the prompt', async () => {
    process.env.GEMINI_API_KEY = 'g';
    process.env.TAVILY_API_KEY = 'k';
    stubTavily({ results: [GENERAL.results[0]] }, { results: [] });
    setGeminiClientForTesting(fakeGemini({ verdict: 'UNVERIFIED', confidence: 'LOW', claim: 'x', summary: 'x' }));
    await verifyWithRAGAndGemini('Some local claim nobody has checked', 'text');
    assert.doesNotMatch(prompts[0], /FACT-CHECKERS:/);
  });

  test('labelFactChecker keeps a real publisher name and leaves other sources alone', () => {
    const base = { id: '1', title: 't', finding: '', stance: 'CONTRADICTING', sourceTier: 'TIER_3_SECONDARY', credibilityScore: 50 } as any;
    assert.equal(labelFactChecker({ ...base, publisher: 'BOOM Live', url: 'https://www.boomlive.in/x' }).publisher, 'BOOM Live');
    assert.equal(labelFactChecker({ ...base, publisher: 'Times of India', url: 'https://timesofindia.indiatimes.com/x' }).factChecker, undefined);
  });
});

describe('official sources and de-duplication', () => {
  test('PIB is an official source, not a fact-checker: primary tier and its own label', () => {
    const base = { id: '1', title: 't', finding: '', stance: 'CONTRADICTING', sourceTier: 'TIER_3_SECONDARY', credibilityScore: 50 } as any;
    const e = labelFactChecker({ ...base, publisher: 'pib.gov.in', url: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2215423' });
    assert.equal(e.sourceTier, 'TIER_1_PRIMARY');
    assert.equal(e.factCheckerKind, 'official');
    assert.equal(e.publisher, 'Press Information Bureau (PIB)');
    assert.equal(ws.tagFactCheckers({ kind: 'web', provider: 'tavily', title: '', url: 'https://static.pib.gov.in/doc.pdf', publisher: 'static.pib.gov.in', snippet: '' }).factCheckerKind, 'official');
    assert.equal(labelFactChecker({ ...base, publisher: 'Alt News', url: 'https://www.altnews.in/x' }).factCheckerKind, undefined);
  });

  test('PTI fact-check desk is recognised, other PTI news is not', () => {
    assert.equal(fc.matchFactChecker('https://www.ptinews.com/fact-detail/No--the-Central-govt-is-not-offering')?.name, 'PTI Fact Check');
    assert.equal(fc.matchFactChecker('https://www.ptinews.com/story/national/x'), null);
  });

  test('the same article from two providers is listed once; the rated fact-check copy wins', async () => {
    process.env.TAVILY_API_KEY = 'k';
    process.env.GOOGLE_FACTCHECK_KEY = 'k';
    stubTavily(
      { results: [] },
      { results: [{ title: 'Factly', url: 'https://factly.in/rbi-350-note-fake/', content: 'fake' }] },
      { claims: [{ text: '350 note', claimReview: [{ publisher: { name: 'Factly' }, url: 'https://www.factly.in/rbi-350-note-fake', textualRating: 'False' }] }] },
    );
    const out = await ws.searchWebEvidence('RBI 350 rupee note');
    assert.equal(out.results.length, 1);
    assert.equal(out.results[0].kind, 'fact-check');
    assert.equal(out.results[0].rating, 'False');
  });

  test('dedupeKey ignores www, trailing slash and fragment but keeps the query', () => {
    assert.equal(ws.dedupeKey('https://www.factly.in/a/#x'), ws.dedupeKey('http://factly.in/a'));
    assert.notEqual(ws.dedupeKey('https://pib.gov.in/P.aspx?PRID=1'), ws.dedupeKey('https://pib.gov.in/P.aspx?PRID=2'));
  });
});

const { alignEvidenceWithVerdict } = await import('../geminiService');

describe('evidence sides follow the claim, not the verdict', () => {
  const item = (url: string, stance: string) => ({ id: url, title: '', publisher: '', url, finding: '', stance, sourceTier: 'TIER_2_REPUTABLE_FACTCHECK', credibilityScore: 80 }) as any;

  test('LIKELY FALSE with debunks filed as "supporting" is swapped, stances follow', () => {
    const r = alignEvidenceWithVerdict('LIKELY FALSE', [item('a', 'SUPPORTING'), item('b', 'CONTEXT')], []);
    assert.equal(r.swapped, true);
    assert.deepEqual(r.supporting, []);
    assert.deepEqual(r.contradicting.map((e) => [e.url, e.stance]), [['a', 'CONTRADICTING'], ['b', 'CONTEXT']]);
  });

  test('LIKELY TRUE with only "contradicting" evidence is swapped', () => {
    const r = alignEvidenceWithVerdict('LIKELY TRUE', [], [item('a', 'CONTRADICTING')]);
    assert.equal(r.swapped, true);
    assert.equal(r.supporting[0].stance, 'SUPPORTING');
  });

  test('consistent, mixed or non-binary verdicts are left alone', () => {
    for (const [v, s, c] of [
      ['LIKELY FALSE', [], [item('a', 'CONTRADICTING')]],
      ['LIKELY FALSE', [item('a', 'SUPPORTING')], [item('b', 'CONTRADICTING')]],
      ['MISLEADING', [item('a', 'SUPPORTING')], []],
      ['UNVERIFIED', [item('a', 'SUPPORTING')], []],
    ] as any[]) {
      const r = alignEvidenceWithVerdict(v, s, c);
      assert.equal(r.swapped, false, v);
      assert.equal(r.supporting, s);
    }
  });

  test('end to end: the live bug (LIKELY FALSE with three debunks under supporting) is corrected and explained', async () => {
    process.env.GEMINI_API_KEY = 'g';
    process.env.TAVILY_API_KEY = 'k';
    stubTavily(GENERAL, FACT_CHECKER_SITES);
    setGeminiClientForTesting({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            verdict: 'LIKELY FALSE',
            confidence: 'HIGH',
            claim: 'RBI issued a 350 rupee note',
            summary: 'Alt News found it is fake.',
            supporting_evidence: [{ title: 'Fake', publisher: 'Alt News', url: 'https://www.altnews.in/viral-bank-closure-fake/', finding: 'Fake', stance: 'SUPPORTING' }],
            contradicting_evidence: [],
          }),
          candidates: [],
        }),
      },
    } as any);
    const r = await verifyWithRAGAndGemini('RBI is releasing a new 350 rupee note', 'text');
    assert.equal(r.supporting_evidence.length, 0);
    assert.equal(r.contradicting_evidence[0].publisher, 'Alt News');
    assert.equal(r.contradicting_evidence[0].stance, 'CONTRADICTING');
    assert.ok(r.limitations.some((l) => /filed all its evidence on the wrong side/.test(l)));
    assert.equal(r.confidence, 'HIGH');
  });
});
