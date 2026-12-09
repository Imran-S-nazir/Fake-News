import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-cache-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of [
  'GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET',
  'HIVE_API_KEY', 'GOOGLE_VISION_API_KEY', 'TRUFOR_DIR', 'RESULT_CACHE_TTL_HOURS', 'MEDIA_CACHE_TTL_HOURS', 'MEDIA_RATE_LIMIT_PER_USER',
]) delete process.env[k];
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const cache = await import('../resultCache');
const auth = await import('../authService');
await auth.initAuthSecret();
const db = await import('../db');
const { apiRouter } = await import('../routes/api');
const { setGeminiClientForTesting } = await import('../geminiService');
const { resetMediaRateLimits, takeMediaSlot, refundMediaSlot } = await import('../mediaGuard');

beforeEach(async () => {
  await cache.clearResultCache();
  resetMediaRateLimits();
  delete process.env.RESULT_CACHE_TTL_HOURS;
  delete process.env.MEDIA_RATE_LIMIT_PER_USER;
});

describe('cache rules', () => {
  test('a miss computes and stores; the identical request is served from the cache', async () => {
    let calls = 0;
    const run = () =>
      cache.withResultCache({ kind: 't', key: 'k1', ttlMs: 60_000, compute: async () => ({ n: ++calls }), cacheable: () => true });
    const a = await run();
    const b = await run();
    assert.deepEqual([a.hit, a.value, b.hit, b.value], [false, { n: 1 }, true, { n: 1 }]);
    assert.ok(b.cachedAt && !Number.isNaN(Date.parse(b.cachedAt)));
    assert.equal(calls, 1);
    assert.equal((await cache.resultCacheStats()).entries, 1);
  });

  test('incomplete results are not stored, so a retry really retries', async () => {
    let calls = 0;
    const run = () => cache.withResultCache({ kind: 't', key: 'k2', ttlMs: 60_000, compute: async () => ++calls, cacheable: () => false });
    await run();
    assert.equal((await run()).hit, false);
    assert.equal(calls, 2);
  });

  test('fresh skips the lookup but replaces the stored result', async () => {
    let calls = 0;
    const run = (fresh = false) => cache.withResultCache({ kind: 't', key: 'k3', ttlMs: 60_000, fresh, compute: async () => ++calls, cacheable: () => true });
    await run();
    const forced = await run(true);
    assert.deepEqual([forced.hit, forced.value], [false, 2]);
    assert.equal((await run()).value, 2);
  });

  test('expired entries and TTL 0 are not used', async () => {
    let calls = 0;
    const run = (ttlMs: number) => cache.withResultCache({ kind: 't', key: 'k4', ttlMs, compute: async () => ++calls, cacheable: () => true });
    await run(1);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal((await run(60_000)).hit, false);
    assert.equal((await run(0)).hit, false);
    assert.equal(calls, 3);
  });

  test('identical requests running at the same time share one computation', async () => {
    let calls = 0;
    const slow = () =>
      cache.withResultCache({
        kind: 't', key: 'k5', ttlMs: 60_000, cacheable: () => true,
        compute: () => new Promise((r) => setTimeout(() => r({ n: ++calls }), 50)),
      });
    const [a, b] = await Promise.all([slow(), slow()]);
    assert.equal(calls, 1);
    assert.deepEqual([a.value, b.value, a.hit || b.hit], [{ n: 1 }, { n: 1 }, true]);
    assert.notEqual(a.value, b.value, 'each caller gets its own copy');
  });

  test('keys: spacing/case ignored for text, not for URLs; any config change (e.g. a new API key) gives a new key', () => {
    assert.equal(cache.normalizeForCache('  The  Earth\nis FLAT ', 'text'), 'the earth is flat');
    assert.equal(cache.normalizeForCache(' https://x.com/A/b ', 'url'), 'https://x.com/A/b');
    const before = cache.cacheKey(['verify', 'text', 'en', '', 'x']);
    process.env.SIGHTENGINE_API_USER = '123';
    const after = cache.cacheKey(['verify', 'text', 'en', '', 'x']);
    delete process.env.SIGHTENGINE_API_USER;
    assert.notEqual(before, after);
    assert.equal(cache.cacheKey(['verify', 'text', 'en', '', 'x']), before);
  });

  test('what counts as complete', () => {
    assert.equal(cache.isCompleteVerification({ verdict: 'LIKELY FALSE', limitations: [] }), true);
    assert.equal(cache.isCompleteVerification({ analysisPerformed: false, limitations: [] }), false);
    assert.equal(cache.isCompleteVerification({ limitations: ['AI analysis timed out, so no analysis was performed.'] }), false);
    assert.equal(cache.isCompleteVerification({ limitations: ['The published fact-check search (Google Fact Check Tools) failed for this check, so ...'] }), false);
    assert.equal(cache.isCompleteForensics({ limitations: ['AI visual inspection was unavailable (check GEMINI_API_KEY / quota ...'] }), false);
    assert.equal(cache.isCompleteForensics({ limitations: [], imagePipeline: { signals: [{ status: 'error' }] } }), false);
    assert.equal(cache.isCompleteForensics({ limitations: [], imagePipeline: { signals: [{ status: 'unavailable' }, { status: 'ran' }] } }), true);
  });

  test('a reused verification gets its own id and time, and says when the original check was made', () => {
    const stored = { id: 'tl-ver-1', timestamp: '2026-01-01T00:00:00.000Z', verdict: 'LIKELY FALSE' };
    const r = cache.asReusedVerification(stored, '2026-01-01T00:00:01.000Z');
    assert.notEqual(r.id, 'tl-ver-1');
    assert.notEqual(r.timestamp, stored.timestamp);
    assert.equal(r.cachedFrom, '2026-01-01T00:00:01.000Z');
    assert.equal(stored.id, 'tl-ver-1', 'the stored copy is not modified');
  });

  test('a refunded media slot can be used again', () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '1';
    assert.equal(takeMediaSlot('u', 1000), null);
    assert.notEqual(takeMediaSlot('u', 1001), null);
    refundMediaSlot('u', 1000);
    assert.equal(takeMediaSlot('u', 1002), null);
  });
});

describe('through the API', () => {
  let server: Server;
  let base: string;
  let geminiCalls = 0;
  const reply = {
    verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'c', summary: 'No such thing.',
    // fields used by the media vision prompt
    assessment: 'Likely Authentic', aiGeneratedProbability: 5, indicators: [], contextNote: 'none',
  };
  const token = (u: string) => auth.generateToken({ userId: u, email: `${u}@t.local`, role: 'r' });
  const post = async (route: string, body: unknown, user?: string) => {
    const r = await fetch(base + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${token(user)}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as any };
  };

  before(async () => {
    for (const id of ['alice', 'bob', 'carol']) {
      await db.createUser({ id, name: id, email: `${id}@t.local`, password_hash: 'x', role: 'analyst', created_at: new Date().toISOString() });
    }
    process.env.GEMINI_API_KEY = 'test-key-for-fingerprint';
    setGeminiClientForTesting({
      models: { generateContent: async () => (geminiCalls++, { text: JSON.stringify(reply), candidates: [] }) },
    } as any);
    const app = express();
    app.use(express.json({ limit: '36mb' }));
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    setGeminiClientForTesting(null);
    delete process.env.GEMINI_API_KEY;
    server.close();
  });
  beforeEach(() => {
    geminiCalls = 0;
  });

  test('the same claim (different spacing/case) is answered from the cache without calling Gemini, with its own id', async () => {
    const a = await post('/api/verify', { content: 'Drinking hot water cures COVID', inputType: 'text', language: 'en' }, 'alice');
    const used = geminiCalls;
    assert.ok(used > 0);
    const b = await post('/api/verify', { content: '  drinking HOT water cures covid ', inputType: 'text', language: 'en' }, 'bob');
    assert.equal(geminiCalls, used, 'no new Gemini call');
    assert.equal(a.json.cachedFrom, undefined);
    assert.ok(b.json.cachedFrom);
    assert.equal(b.json.verdict, a.json.verdict);
    assert.notEqual(b.json.id, a.json.id);
  });

  test('a different language is a different check', async () => {
    await post('/api/verify', { content: 'Claim X', inputType: 'text', language: 'en' });
    const used = geminiCalls;
    const hi = await post('/api/verify', { content: 'Claim X', inputType: 'text', language: 'hi' });
    assert.ok(geminiCalls > used);
    assert.equal(hi.json.cachedFrom, undefined);
  });

  test('"Re-check now" (fresh) runs a new check', async () => {
    await post('/api/verify', { content: 'Claim Y', inputType: 'text', language: 'en' });
    const used = geminiCalls;
    const again = await post('/api/verify', { content: 'Claim Y', inputType: 'text', language: 'en', fresh: true });
    assert.ok(geminiCalls > used);
    assert.equal(again.json.cachedFrom, undefined);
  });

  test('the social scanner and bot share the cache for the same post', async () => {
    await post('/api/social/scan', { postText: 'WhatsApp will charge Rs 99', language: 'en' });
    const used = geminiCalls;
    const bot = await post('/api/bot/message', { text: 'WhatsApp will charge Rs 99', language: 'en' });
    assert.equal(geminiCalls, used);
    assert.ok(bot.json.fullAnalysis.cachedFrom);
  });

  test('a failed check (AI unavailable) is not cached', async () => {
    setGeminiClientForTesting(null);
    const saved = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const first = await post('/api/verify', { content: 'Claim Z', inputType: 'text', language: 'en' });
      assert.equal(first.json.verdict, 'UNVERIFIED');
      assert.equal((await cache.resultCacheStats()).entries, 0);
    } finally {
      process.env.GEMINI_API_KEY = saved;
      setGeminiClientForTesting({
        models: { generateContent: async () => (geminiCalls++, { text: JSON.stringify(reply), candidates: [] }) },
      } as any);
    }
  });

  test('a reused image check is free: it gives back its rate-limit slot', async () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '2';
    const img = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'c2pa', 'plain.jpg')).toString('base64');
    const first = await post('/api/media/forensics', { mediaUrl: img, mediaType: 'image' }, 'carol');
    assert.equal(first.status, 200);
    assert.equal(first.json.cachedFrom, undefined);
    if (!cache.isCompleteForensics(first.json)) return; // environment without the Python worker: nothing was cached
    const second = await post('/api/media/forensics', { mediaUrl: img, mediaType: 'image' }, 'carol');
    const third = await post('/api/media/forensics', { mediaUrl: img, mediaType: 'image' }, 'carol');
    assert.deepEqual([second.status, third.status], [200, 200], 'without the refund the third request would be rate limited');
    assert.ok(second.json.cachedFrom && third.json.cachedFrom);
    // A different file is a new, counted check
    const other = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'c2pa', 'camera.jpg')).toString('base64');
    assert.equal((await post('/api/media/forensics', { mediaUrl: other, mediaType: 'image' }, 'carol')).status, 200);
    assert.equal((await post('/api/media/forensics', { mediaUrl: other, mediaType: 'image', fresh: true }, 'carol')).status, 429);
  });
});
