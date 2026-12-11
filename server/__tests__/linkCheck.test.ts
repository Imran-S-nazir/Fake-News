import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-links-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'GEMINI_SEARCH_GROUNDING']) delete process.env[k];

const { dropDeadLinks, setLinkStatusForTesting, isGone } = await import('../linkCheck');
const { safeFetch } = await import('../safeFetch');
const { verifyWithRAGAndGemini, setGeminiClientForTesting } = await import('../geminiService');

const statuses: Record<string, number | null> = {
  'https://a.test/ok': 200,
  'https://a.test/gone': 410,
  'https://a.test/missing': 404,
  'https://a.test/bots-blocked': 403,
  'https://a.test/timeout': null,
};

describe('dropDeadLinks', () => {
  afterEach(() => setLinkStatusForTesting(null));

  test('only pages answering 404 or 410 are removed; blocked or unreachable pages are kept', async () => {
    const asked: string[] = [];
    setLinkStatusForTesting(async (u) => {
      asked.push(u);
      return statuses[u] ?? null;
    });
    const items = Object.keys(statuses).map((url) => ({ url }));
    const r = await dropDeadLinks([...items, { url: 'https://a.test/ok' }]);
    assert.deepEqual(r.kept.map((i) => i.url), ['https://a.test/ok', 'https://a.test/bots-blocked', 'https://a.test/timeout', 'https://a.test/ok']);
    assert.equal(r.removed, 2);
    assert.equal(asked.filter((u) => u === 'https://a.test/ok').length, 1, 'each URL is checked once');
  });

  test('a failing lookup keeps the item', async () => {
    setLinkStatusForTesting(async () => {
      throw new Error('boom');
    });
    assert.equal((await dropDeadLinks([{ url: 'https://a.test/x' }])).removed, 0);
  });

  test('inside the test runner the real network check is off by default', async () => {
    const r = await dropDeadLinks([{ url: 'https://example.invalid/whatever' }]);
    assert.equal(r.removed, 0);
  });

  test('isGone', () => {
    assert.equal(isGone(404), true);
    assert.equal(isGone(410), true);
    for (const s of [200, 301, 403, 429, 500, null]) assert.equal(isGone(s), false);
  });
});

describe('safeFetch statusOnly', () => {
  test('returns the status without reading the body, following redirects', async () => {
    let bodiesSent = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/moved') {
        res.writeHead(301, { location: '/gone' });
        return res.end();
      }
      res.writeHead(req.url === '/gone' ? 410 : 200, { 'content-type': 'text/html' });
      bodiesSent++;
      res.end('x'.repeat(1_000_000));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const allowAddress = () => true;
      const gone = await safeFetch(`${base}/moved`, { statusOnly: true, allowAddress, maxBytes: 10 });
      assert.equal(gone.status, 410);
      assert.equal(gone.body.length, 0);
      const ok = await safeFetch(`${base}/page`, { statusOnly: true, allowAddress, maxBytes: 10 });
      assert.equal(ok.status, 200, 'a large page does not hit the size limit');
      assert.ok(bodiesSent >= 1);
    } finally {
      server.close();
    }
  });

  test('still refuses internal addresses', async () => {
    await assert.rejects(safeFetch('http://127.0.0.1:1/', { statusOnly: true }), /Private or reserved/);
  });
});

describe('verification drops cited pages that no longer exist', () => {
  afterEach(() => {
    setGeminiClientForTesting(null);
    setLinkStatusForTesting(null);
  });

  const fakeGemini = (data: any, chunks: Array<{ uri: string; title: string }>) =>
    ({
      models: {
        generateContent: async () => ({
          text: JSON.stringify(data),
          candidates: [{ groundingMetadata: { groundingChunks: chunks.map((c) => ({ web: c })) } }],
        }),
      },
    }) as any;

  test('a 410 source is removed with a stated limitation; a live source is kept', async () => {
    const live = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/LIVE';
    const dead = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/DEAD';
    setGeminiClientForTesting(
      fakeGemini(
        {
          verdict: 'LIKELY FALSE',
          confidence: 'HIGH',
          claim: 'c',
          summary: 's',
          contradicting_evidence: [
            { title: 'WHO', publisher: 'WHO', url: 'https://www.who.int/a', finding: 'f', stance: 'CONTRADICTING' },
            { title: 'Blog', publisher: 'Blog', url: 'https://blog.example.com/b', finding: 'f', stance: 'CONTRADICTING' },
          ],
        },
        [
          { uri: live, title: 'who.int' },
          { uri: dead, title: 'blog.example.com' },
        ],
      ),
    );
    setLinkStatusForTesting(async (u) => (u === dead ? 410 : 200));
    const r = await verifyWithRAGAndGemini('Some health claim about lemon water', 'text');
    assert.deepEqual(r.contradicting_evidence.map((e) => e.url), [live]);
    assert.ok(r.limitations.some((l) => /1 cited page\(s\) were removed because they no longer exist/.test(l)));
    assert.equal(r.confidence, 'HIGH', 'a verdict still backed by a live source keeps its confidence');
  });

  test('when every cited page is gone, confidence drops to LOW', async () => {
    const dead = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/DEAD2';
    setGeminiClientForTesting(
      fakeGemini(
        {
          verdict: 'LIKELY FALSE',
          confidence: 'HIGH',
          claim: 'c',
          summary: 's',
          contradicting_evidence: [{ title: 'Blog', publisher: 'Blog', url: 'https://blog.example.com/c', finding: 'f', stance: 'CONTRADICTING' }],
        },
        [{ uri: dead, title: 'blog.example.com' }],
      ),
    );
    setLinkStatusForTesting(async () => 404);
    const r = await verifyWithRAGAndGemini('Another claim about ginger tea', 'text');
    assert.equal(r.contradicting_evidence.length, 0);
    assert.equal(r.confidence, 'LOW');
  });
});
