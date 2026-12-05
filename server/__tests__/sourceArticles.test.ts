import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { extractNewsApiArticles } from '../sourceArticles';

delete process.env.NEWS_API_KEY;
const { apiRouter } = await import('../routes/api');

const realFetch = globalThis.fetch;
let newsApiCalls: string[] = [];

/** Routes NewsAPI requests to a canned reply; everything else (the test's own HTTP calls) goes to the real fetch. */
function stubNewsApi(reply: (() => Response) | 'throw') {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.startsWith('https://newsapi.org/')) {
      newsApiCalls.push(url);
      if (reply === 'throw') throw new Error('network down');
      return reply();
    }
    return realFetch(input, init);
  }) as typeof fetch;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const FABRICATION_MARKERS = ['images.unsplash.com', 'Fact-Checking Desk', 'Editorial Standards', 'Central Banks Reassess'];

describe('extractNewsApiArticles', () => {
  test('keeps real fields, invents nothing, drops removed/off-domain/invalid items', () => {
    const out = extractNewsApiArticles(
      [
        { title: 'Real story', description: 'Desc', url: 'https://www.reuters.com/world/real-story', publishedAt: '2026-11-30T10:00:00Z', source: { name: 'Reuters' }, urlToImage: 'https://cdn.reuters.com/a.jpg' },
        { title: 'No date or image', url: 'https://reuters.com/world/no-date', source: {} },
        { title: '[Removed]', url: 'https://removed.com' },
        { title: 'Off domain', url: 'https://evilreuters.com/x' },
        { title: 'Bad url', url: 'javascript:alert(1)' },
        { title: '', url: 'https://reuters.com/empty-title' },
        null,
      ],
      'reuters.com'
    );
    assert.deepEqual(out, [
      { title: 'Real story', description: 'Desc', url: 'https://www.reuters.com/world/real-story', publishedAt: '2026-11-30T10:00:00Z', source: 'Reuters', image: 'https://cdn.reuters.com/a.jpg' },
      { title: 'No date or image', description: '', url: 'https://reuters.com/world/no-date', publishedAt: undefined, source: 'reuters.com', image: undefined },
    ]);
  });
  test('malformed payloads give an empty list', () => {
    assert.deepEqual(extractNewsApiArticles(undefined, 'reuters.com'), []);
    assert.deepEqual(extractNewsApiArticles({}, 'reuters.com'), []);
  });
});

describe('GET /api/sources/:domain/articles', () => {
  let server: Server;
  let base: string;
  before(async () => {
    const app = express();
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete process.env.NEWS_API_KEY;
    newsApiCalls = [];
  });

  const get = async (domain: string, q = '') => {
    const res = await realFetch(`${base}/api/sources/${encodeURIComponent(domain)}/articles${q}`);
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: JSON.parse(text) };
  };
  const assertNoFabrication = (text: string) => {
    for (const m of FABRICATION_MARKERS) assert.ok(!text.includes(m), `response contains fabricated marker "${m}"`);
  };

  test('bug repro: NewsAPI returns 0 articles for reuters.com -> empty list, status no_results', async () => {
    process.env.NEWS_API_KEY = 'k';
    stubNewsApi(() => json({ status: 'ok', totalResults: 0, articles: [] }));
    const { status, body, text, headers } = await get('reuters.com');
    assert.equal(status, 200);
    assert.deepEqual(body.articles, []);
    assert.equal(body.status, 'no_results');
    assert.equal(headers.get('cache-control'), 'no-store');
    assertNoFabrication(text);
  });

  test('no API key -> status not_configured, no articles, NewsAPI not called', async () => {
    const { body, text } = await get('reuters.com');
    assert.deepEqual(body.articles, []);
    assert.equal(body.status, 'not_configured');
    assert.equal(newsApiCalls.length, 0);
    assertNoFabrication(text);
  });

  test('NewsAPI error / network failure -> 502 unavailable, no articles', async () => {
    process.env.NEWS_API_KEY = 'k';
    for (const reply of [() => json({ status: 'error', code: 'rateLimited', message: 'limit' }, 429), 'throw' as const]) {
      stubNewsApi(reply);
      const { status, body, text } = await get('snopes.com');
      assert.equal(status, 502);
      assert.deepEqual(body.articles, []);
      assert.equal(body.status, 'unavailable');
      assertNoFabrication(text);
    }
  });

  test('real NewsAPI articles are returned unchanged with status ok', async () => {
    process.env.NEWS_API_KEY = 'k';
    stubNewsApi(() =>
      json({ status: 'ok', articles: [{ title: 'Real', description: 'D', url: 'https://www.reuters.com/a/real', publishedAt: '2026-11-29T00:00:00Z', source: { name: 'Reuters' } }] })
    );
    const { body } = await get('WWW.Reuters.com', '?limit=5');
    assert.equal(body.status, 'ok');
    assert.equal(body.source, 'newsapi_live');
    assert.deepEqual(body.articles, [
      { title: 'Real', description: 'D', url: 'https://www.reuters.com/a/real', publishedAt: '2026-11-29T00:00:00Z', source: 'Reuters' },
    ]);
    const called = new URL(newsApiCalls[0]);
    assert.equal(called.searchParams.get('domains'), 'reuters.com');
    assert.equal(called.searchParams.get('pageSize'), '5');
  });

  test('domain cannot inject extra NewsAPI query parameters', async () => {
    process.env.NEWS_API_KEY = 'k';
    stubNewsApi(() => json({ status: 'ok', articles: [] }));
    const { status } = await get('reuters.com&domains=evil.com');
    assert.equal(status, 400);
    assert.equal(newsApiCalls.length, 0);
  });

  test('invalid domain -> 400', async () => {
    assert.equal((await get('localhost')).status, 400);
  });
});
