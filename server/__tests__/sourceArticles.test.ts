import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { extractNewsApiArticles, extractTavilyArticles, looksLikeArticle } from '../sourceArticles';

delete process.env.NEWS_API_KEY;
delete process.env.TAVILY_API_KEY;
const { apiRouter } = await import('../routes/api');

const realFetch = globalThis.fetch;
let newsApiCalls: string[] = [];
let tavilyCalls: any[] = [];
let tavilyReply: (() => Response) | 'throw' = () => new Response('{"results":[]}', { status: 200, headers: { 'content-type': 'application/json' } });

/** Routes NewsAPI requests to a canned reply; everything else (the test's own HTTP calls) goes to the real fetch. */
function stubNewsApi(reply: (() => Response) | 'throw') {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.startsWith('https://api.tavily.com/')) {
      tavilyCalls.push(JSON.parse(String(init?.body || '{}')));
      if (tavilyReply === 'throw') throw new Error('tavily down');
      return tavilyReply();
    }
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
    delete process.env.TAVILY_API_KEY;
    tavilyCalls = [];
    tavilyReply = () => json({ results: [] });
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

  test('NewsAPI has nothing for an Indian site -> Tavily news search of that site is used', async () => {
    process.env.NEWS_API_KEY = 'k';
    process.env.TAVILY_API_KEY = 't';
    stubNewsApi(() => json({ status: 'ok', totalResults: 0, articles: [] }));
    tavilyReply = () =>
      json({
        results: [
          { title: 'Older story', url: 'https://www.thehindu.com/news/national/rbi-keeps-repo-rate-unchanged/article70011111.ece', content: 'Body one', published_date: 'Mon, 01 Dec 2026 10:00:00 GMT' },
          { title: 'Newest story', url: 'https://www.thehindu.com/news/national/monsoon-session-ends-early/article70022222.ece', content: 'Body two', published_date: 'Tue, 09 Dec 2026 10:00:00 GMT' },
          { title: 'Other site', url: 'https://www.ndtv.com/x', content: 'x' },
          { title: 'Tag page', url: 'https://www.thehindu.com/tag/rbi/', content: 'x' },
        ],
      });
    const { status, body, text } = await get('thehindu.com');
    assert.equal(status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.source, 'tavily_news');
    assert.deepEqual(body.articles.map((a: any) => a.title), ['Newest story', 'Older story']);
    assert.equal(body.articles[0].publishedAt, '2026-12-09T10:00:00.000Z');
    assert.deepEqual(tavilyCalls[0].include_domains, ['thehindu.com']);
    assert.equal(tavilyCalls[0].topic, 'news');
    assertNoFabrication(text);
  });

  test('NewsAPI articles are used first; Tavily is not called', async () => {
    process.env.NEWS_API_KEY = 'k';
    process.env.TAVILY_API_KEY = 't';
    stubNewsApi(() => json({ status: 'ok', articles: [{ title: 'Real', url: 'https://www.reuters.com/a/real', source: { name: 'Reuters' } }] }));
    const { body } = await get('reuters.com');
    assert.equal(body.source, 'newsapi_live');
    assert.equal(tavilyCalls.length, 0);
  });

  test('NewsAPI down but Tavily answers -> articles; both down -> 502 unavailable', async () => {
    process.env.NEWS_API_KEY = 'k';
    process.env.TAVILY_API_KEY = 't';
    stubNewsApi('throw');
    tavilyReply = () => json({ results: [{ title: 'Story', url: 'https://www.ndtv.com/india-news/flood-alert-issued-in-assam-districts-9876543', content: 'c' }] });
    assert.equal((await get('ndtv.com')).body.status, 'ok');
    tavilyReply = 'throw';
    const both = await get('ndtv.com');
    assert.equal(both.status, 502);
    assert.equal(both.body.status, 'unavailable');
  });

  test('only Tavily configured -> it is used; nothing found -> no_results with an honest message', async () => {
    process.env.TAVILY_API_KEY = 't';
    stubNewsApi(() => json({ status: 'ok', articles: [] }));
    const { status, body } = await get('indianexpress.com');
    assert.equal(status, 200);
    assert.equal(body.status, 'no_results');
    assert.equal(newsApiCalls.length, 0);
    assert.match(body.message, /does not mean the source published nothing/);
  });

  test('extractTavilyArticles keeps only article pages on the requested domain', () => {
    const out = extractTavilyArticles({ results: [
      { title: 'A', url: 'https://indianexpress.com/article/india/daily-catch-up-tata-sons-neet-leak-9512345/' },
      { title: 'ePaper', url: 'https://indianexpress.com/express-plus/today-newsstand' },
      { title: 'About', url: 'https://indianexpress.com/about/express-explained' },
      { title: '', url: 'https://indianexpress.com/article/india/b-123/' },
      { title: 'Home', url: 'https://indianexpress.com/' },
      { title: 'Evil', url: 'https://indianexpress.com.evil.example/x' },
      { title: 'Bad', url: 'javascript:alert(1)' },
    ] }, 'indianexpress.com');
    assert.deepEqual(out.map((a) => a.title), ['A']);
    assert.equal(out[0].image, undefined, 'no invented images');
  });

  test('looksLikeArticle: real article links pass, site pages do not', () => {
    const yes = [
      'https://www.ndtv.com/world-news/elon-musks-father-errol-hospitalised-in-rome',
      'https://timesofindia.indiatimes.com/world/us/some-story/articleshow/126543210.cms',
      'https://www.thehindu.com/news/national/bjp-calls-memoir-launch-a-self-goal/article70300000.ece',
    ];
    const no = [
      'https://www.thehindu.com/', 'https://www.thehindu.com/latest-news', 'https://www.thehindu.com/news/national',
      'https://www.thehindu.com/about', 'https://indianexpress.com/express-plus/today-newsstand', 'https://www.thehindu.com/videos',
      'https://www.ndtv.com/topic/rbi-monetary-policy-news', 'https://www.thehindu.com/tag/some-long-tag-name/',
    ];
    for (const u of yes) assert.equal(looksLikeArticle(new URL(u)), true, u);
    for (const u of no) assert.equal(looksLikeArticle(new URL(u)), false, u);
  });

  test('invalid domain -> 400', async () => {
    assert.equal((await get('localhost')).status, 400);
  });
});
