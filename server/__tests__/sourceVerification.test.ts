import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { EvidenceItem } from '../../src/types';
import {
  normalizeHostname,
  hostnameMatchesDomain,
  articleHostname,
  extractFactCheckApiVerifications,
} from '../sourceVerification';

// Ensure no real Google Fact Check API call is made unless a test opts in.
delete process.env.GOOGLE_FACTCHECK_KEY;
delete process.env.GEMINI_API_KEY;

const { apiRouter } = await import('../routes/api');

const TODAY = new Date().toISOString().split('T')[0];

function ev(partial: Partial<EvidenceItem>): EvidenceItem {
  return {
    id: `ev-${Math.random().toString(36).slice(2)}`,
    title: 'Fact check article',
    publisher: 'Some Publisher',
    url: 'https://example.org/fact-check/item',
    finding: 'Finding',
    stance: 'CONTRADICTING',
    sourceTier: 'TIER_2_REPUTABLE_FACTCHECK',
    credibilityScore: 90,
    ...partial,
  };
}

describe('normalizeHostname', () => {
  test('lower-cases, strips www., trailing dot, scheme and path', () => {
    assert.equal(normalizeHostname('Snopes.COM'), 'snopes.com');
    assert.equal(normalizeHostname('  WWW.Snopes.com. '), 'snopes.com');
    assert.equal(normalizeHostname('https://www.snopes.com/fact-check/x'), 'snopes.com');
  });
  test('rejects empty, single-label, IP and garbage input', () => {
    for (const bad of ['', '   ', 'localhost', 'snopes', '127.0.0.1', 'not a domain', 'javascript:alert(1)', '..', undefined, 42]) {
      assert.equal(normalizeHostname(bad as any), null, `expected null for ${String(bad)}`);
    }
  });
});

describe('hostnameMatchesDomain (matching policy)', () => {
  test('exact match', () => assert.ok(hostnameMatchesDomain('snopes.com', 'snopes.com')));
  test('article on a subdomain of the requested domain matches', () =>
    assert.ok(hostnameMatchesDomain('factcheck.afp.com', 'afp.com')));
  test('root-domain article does not verify for a requested subdomain', () =>
    assert.equal(hostnameMatchesDomain('afp.com', 'factcheck.afp.com'), false));
  test('look-alike and malicious domains never match', () => {
    for (const host of ['evilsnopes.com', 'snopes.com.evil.net', 'snopes.co', 'snopes-com.net', 'xn--snpes-pta.com', 'snopes.comm']) {
      assert.equal(hostnameMatchesDomain(host, 'snopes.com'), false, host);
    }
  });
  test('public-suffix-like requested domains only match exactly', () => {
    assert.equal(hostnameMatchesDomain('bbc.co.uk', 'co.uk'), false);
    assert.equal(hostnameMatchesDomain('pib.gov.in', 'gov.in'), false);
    assert.ok(hostnameMatchesDomain('www.bbc.co.uk'.replace(/^www\./, ''), 'bbc.co.uk'));
  });
});

describe('articleHostname', () => {
  test('requires http(s) article URL with a path', () => {
    assert.equal(articleHostname('https://WWW.Snopes.com/fact-check/a'), 'snopes.com');
    assert.equal(articleHostname('https://snopes.com'), null);
    assert.equal(articleHostname('https://snopes.com/'), null);
    assert.equal(articleHostname('ftp://snopes.com/a'), null);
    assert.equal(articleHostname('https://snopes.com@evil.net/a'), null);
    assert.equal(articleHostname(''), null);
    assert.equal(articleHostname(undefined), null);
    assert.equal(articleHostname('not a url'), null);
  });
});

describe('extractFactCheckApiVerifications', () => {
  const claims = [
    {
      text: 'Claim A',
      claimant: 'Viral post',
      claimDate: '2020-01-01',
      claimReview: [
        { publisher: { name: 'PolitiFact', site: 'politifact.com' }, url: 'https://www.politifact.com/factchecks/a', textualRating: 'False', reviewDate: '2024-03-01T00:00:00Z' },
        { publisher: { name: 'Snopes', site: 'snopes.com' }, url: 'https://www.snopes.com/fact-check/a', textualRating: 'Mostly False', reviewDate: '2024-03-05T00:00:00Z' },
      ],
    },
    { text: 'Claim B', claimReview: [{ publisher: { name: 'Snopes' }, url: 'https://snopes.com/fact-check/b' }] }, // no rating
    { text: 'Claim C', claimReview: [{ publisher: {}, textualRating: 'False' }] }, // no url, empty site
  ];

  test('matches on any review (not just the first) using the review URL', () => {
    const out = extractFactCheckApiVerifications(claims, 'snopes.com');
    assert.deepEqual(out, [
      {
        title: 'Claim A',
        rating: 'Mostly False',
        url: 'https://www.snopes.com/fact-check/a',
        publisher: 'Snopes',
        date: '2024-03-05T00:00:00Z',
        claimant: 'Viral post',
      },
    ]);
  });
  test('empty publisher site no longer matches every domain', () => {
    assert.deepEqual(extractFactCheckApiVerifications(claims, 'example-blog.net'), []);
  });
  test('tolerates malformed payloads', () => {
    assert.deepEqual(extractFactCheckApiVerifications(undefined, 'snopes.com'), []);
    assert.deepEqual(extractFactCheckApiVerifications([null, {}, { text: 'x', claimReview: 'bad' }], 'snopes.com'), []);
  });
});

describe('GET /api/claims/verify-by-source', () => {
  let server: Server;
  let base: string;
  const CLAIM = 'Zorblax quantum turnip implants broadcast thoughts satellites';

  // The endpoint only reports published fact-checks from Google Fact Check Tools; stub that API.
  const realFetch = globalThis.fetch;
  const ZORBLAX_REVIEWS = [
    {
      text: CLAIM,
      claimReview: [
        { publisher: { name: 'Snopes', site: 'snopes.com' }, url: 'https://www.snopes.com/fact-check/zorblax-turnip', textualRating: 'False', reviewDate: '2026-05-01' },
        { publisher: { name: 'AFP Fact Check', site: 'afp.com' }, url: 'https://factcheck.afp.com/zorblax', textualRating: 'False' },
        { publisher: { name: 'Example Blog' }, url: '', textualRating: 'False' }, // missing URL
        { publisher: { name: 'Homepage Only' }, url: 'https://homepage-only.org', textualRating: 'False' }, // no article path
        { publisher: { name: 'Unknown publisher' }, url: 'not-a-url', textualRating: 'True' },
      ],
    },
  ];

  before(async () => {
    process.env.GOOGLE_FACTCHECK_KEY = 'test-key';
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.startsWith('https://factchecktools.googleapis.com/')) {
        const query = new URL(url).searchParams.get('query');
        return new Response(JSON.stringify(query === CLAIM ? { claims: ZORBLAX_REVIEWS } : {}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    const app = express();
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    globalThis.fetch = realFetch;
    delete process.env.GOOGLE_FACTCHECK_KEY;
    return new Promise<void>((r) => server.close(() => r()));
  });

  const check = async (claim: string, domain: string) => {
    const res = await fetch(`${base}/api/claims/verify-by-source?claim=${encodeURIComponent(claim)}&domain=${encodeURIComponent(domain)}`);
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };

  test('same claim + same verified domain returns the genuine record', async () => {
    const { status, body, headers } = await check(CLAIM, 'snopes.com');
    assert.equal(status, 200);
    assert.equal(headers.get('cache-control'), 'no-store');
    assert.equal(body.hasVerified, true);
    assert.equal(body.sourceDomain, 'snopes.com');
    assert.deepEqual(body.verifications, [
      { title: CLAIM, rating: 'False', url: 'https://www.snopes.com/fact-check/zorblax-turnip', publisher: 'Snopes', date: '2026-05-01' },
    ]);
  });

  test('bug repro: same claim, unrelated domain -> hasVerified false, nothing fabricated', async () => {
    const { body } = await check(CLAIM, 'example-blog.net');
    assert.equal(body.hasVerified, false);
    assert.deepEqual(body.verifications, []);
    const text = JSON.stringify(body);
    assert.ok(!text.includes('EXAMPLE-BLOG.NET'));
    assert.ok(!text.includes('LIKELY FALSE'));
    assert.ok(!text.includes(TODAY));
  });

  test('domain whose evidence has missing / invalid / homepage-only URL is not verified', async () => {
    for (const d of ['homepage-only.org', 'example-blog.net']) {
      assert.equal((await check(CLAIM, d)).body.hasVerified, false, d);
    }
  });

  test('case and www. differences are normalised', async () => {
    for (const d of ['SNOPES.COM', 'www.Snopes.com', 'https://www.snopes.com/']) {
      const { body } = await check(CLAIM, d);
      assert.equal(body.hasVerified, true, d);
      assert.equal(body.sourceDomain, 'snopes.com');
    }
  });

  test('subdomain article counts for the root domain, not vice versa', async () => {
    const root = await check(CLAIM, 'afp.com');
    assert.equal(root.body.hasVerified, true);
    assert.equal(root.body.verifications[0].url, 'https://factcheck.afp.com/zorblax');
    assert.equal(root.body.verifications[0].date, undefined);
    assert.equal((await check(CLAIM, 'other.snopes.com')).body.hasVerified, false);
  });

  test('look-alike / malicious domains do not match', async () => {
    for (const d of ['evilsnopes.com', 'snopes.com.evil.net', 'snopes.co', 'sno.pes.com', 'snopes']) {
      const { status, body } = await check(CLAIM, d);
      assert.ok(status === 400 || body.hasVerified === false, d);
    }
  });

  test('claim not found -> hasVerified false (existing behaviour)', async () => {
    const { status, body } = await check('Completely unrelated qwxyz plorbnik statement', 'snopes.com');
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.hasVerified, false);
    assert.deepEqual(body.verifications, []);
  });

  test('missing or invalid parameters -> 400', async () => {
    assert.equal((await fetch(`${base}/api/claims/verify-by-source?claim=x`)).status, 400);
    assert.equal((await check(CLAIM, '   ')).status, 400);
    assert.equal((await check(CLAIM, 'localhost')).status, 400);
  });

  describe('with Google Fact Check API', () => {
    const realFetch = globalThis.fetch;
    beforeEach(() => {
      process.env.GOOGLE_FACTCHECK_KEY = 'test-key';
      globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(input);
        if (url.startsWith('https://factchecktools.googleapis.com/')) {
          return new Response(
            JSON.stringify({
              claims: [
                {
                  text: 'Remote claim',
                  claimReview: [
                    { publisher: { name: 'PolitiFact', site: 'politifact.com' }, url: 'https://www.politifact.com/factchecks/remote', textualRating: 'Pants on Fire', reviewDate: '2025-01-02T00:00:00Z' },
                  ],
                },
                { text: 'Remote claim no site', claimReview: [{ publisher: { name: 'Anon' }, textualRating: 'False' }] },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return realFetch(input, init);
      }) as typeof fetch;
    });
    afterEach(() => {
      globalThis.fetch = realFetch;
      delete process.env.GOOGLE_FACTCHECK_KEY;
    });

    test('remote review is returned only for its own publisher domain', async () => {
      const own = await check('Remote claim', 'politifact.com');
      assert.equal(own.body.hasVerified, true);
      assert.deepEqual(own.body.verifications, [
        { title: 'Remote claim', rating: 'Pants on Fire', url: 'https://www.politifact.com/factchecks/remote', publisher: 'PolitiFact', date: '2025-01-02T00:00:00Z' },
      ]);

      const other = await check('Remote claim', 'example-blog.net');
      assert.equal(other.body.hasVerified, false);
      assert.deepEqual(other.body.verifications, []);
    });
  });

  describe('when the fact-check search cannot run', () => {
    const realFetch2 = globalThis.fetch;
    let factCheckCalls = 0;
    let reply = () => new Response('{}', { status: 200 });
    beforeEach(() => {
      factCheckCalls = 0;
      globalThis.fetch = (async (input: any, init?: any) => {
        if (String(input).startsWith('https://factchecktools.googleapis.com/')) {
          factCheckCalls++;
          return reply();
        }
        return realFetch2(input, init);
      }) as typeof fetch;
    });
    afterEach(() => {
      globalThis.fetch = realFetch2;
      delete process.env.GOOGLE_FACTCHECK_KEY;
      delete process.env.GEMINI_API_KEY;
    });

    test('a Gemini key is not used: reports not_configured without calling Google', async () => {
      process.env.GEMINI_API_KEY = 'gemini-key';
      const { body } = await check(CLAIM, 'snopes.com');
      assert.equal(factCheckCalls, 0);
      assert.equal(body.hasVerified, false);
      assert.equal(body.status, 'not_configured');
      assert.match(body.message, /not configured/);
    });

    test('a rejected key reports failed, not "no record found"', async () => {
      process.env.GOOGLE_FACTCHECK_KEY = 'bad-key';
      reply = () => new Response('{"error":{"code":401}}', { status: 401 });
      const { body } = await check(CLAIM, 'snopes.com');
      assert.equal(factCheckCalls, 1);
      assert.equal(body.status, 'failed');
      assert.match(body.message, /invalid or the API is not enabled/);
    });

    test('a successful search reports checked', async () => {
      process.env.GOOGLE_FACTCHECK_KEY = 'good-key';
      reply = () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      const { body } = await check(CLAIM, 'snopes.com');
      assert.equal(body.status, 'checked');
      assert.equal(body.message, undefined);
    });
  });
});
