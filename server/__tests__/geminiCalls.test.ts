import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// How many Gemini requests each kind of check makes, and that models out of quota are skipped.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-geminicalls-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of [
  'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY',
  'GOOGLE_VISION_API_KEY', 'TRUFOR_DIR', 'GEMINI_MODEL', 'MEDIA_RATE_LIMIT_PER_USER',
]) delete process.env[k];
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_SEARCH_GROUNDING = 'off';
process.env.RESULT_CACHE_TTL_HOURS = '0';
process.env.MEDIA_CACHE_TTL_HOURS = '0';

const { setGeminiClientForTesting, quotaPauseMs, resetGeminiModelPauses, verifyWithRAGAndGemini } = await import('../geminiService');
const auth = await import('../authService');
await auth.initAuthSecret();
const db = await import('../db');
const { apiRouter } = await import('../routes/api');
const { resetMediaRateLimits } = await import('../mediaGuard');

const realFetch = globalThis.fetch;

/** Fake Gemini that records each request; `fail(model)` decides per model whether to throw. */
function fakeGemini(reply: any, fail: (model: string) => any = () => null) {
  const calls: Array<{ model: string; schemaKeys: string[]; parts: number }> = [];
  const client = {
    models: {
      generateContent: async (req: any) => {
        calls.push({ model: req.model, schemaKeys: Object.keys(req.config?.responseSchema?.properties || {}), parts: req.contents[0].parts.length });
        const err = fail(req.model);
        if (err) throw err;
        return { text: JSON.stringify(reply), candidates: [] };
      },
    },
  } as any;
  return { client, calls };
}

const quotaError = (perDay: boolean) =>
  Object.assign(
    new Error(
      JSON.stringify({
        error: {
          code: 429,
          message: 'You exceeded your current quota.',
          details: [
            { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: perDay ? 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' : 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] },
            { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '34s' },
          ],
        },
      })
    ),
    { status: 429 }
  );

beforeEach(() => resetGeminiModelPauses());
after(() => {
  setGeminiClientForTesting(null);
  globalThis.fetch = realFetch;
});

describe('models out of quota', () => {
  test('pause length: daily quota ~1 hour, per-minute quota uses Google\'s suggested delay', () => {
    assert.equal(quotaPauseMs(quotaError(true).message), 60 * 60_000);
    assert.equal(quotaPauseMs(quotaError(false).message), 34_000);
    assert.equal(quotaPauseMs('Please retry in 12.5s.'), 12_500);
    assert.equal(quotaPauseMs('Resource exhausted'), 60_000);
    assert.equal(quotaPauseMs('retry in 1s'), 10_000, 'never shorter than 10 s');
  });

  test('a model that answered 429 is skipped on later calls instead of failing again each time', async () => {
    const { client, calls } = fakeGemini({ verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'c', summary: 's' }, (m) =>
      m === 'gemini-3.8-flash' || m === 'gemini-3.5-flash' ? quotaError(true) : null
    );
    setGeminiClientForTesting(client);
    await verifyWithRAGAndGemini('first claim', 'text');
    assert.deepEqual(calls.map((c) => c.model), ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-flash-latest']);
    calls.length = 0;
    await verifyWithRAGAndGemini('second claim', 'text');
    assert.deepEqual(calls.map((c) => c.model), ['gemini-flash-latest'], 'exhausted models not retried');
  });
});

describe('Gemini requests per check', () => {
  let server: Server;
  let base: string;
  let calls: Array<{ model: string; schemaKeys: string[]; parts: number }>;
  const token = auth.generateToken({ userId: 'gc-user', email: 'gc@t.local', role: 'r' });
  const reply = {
    verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'Penguins signed a treaty', summary: 's',
    assessment: 'Likely Authentic', aiGeneratedProbability: 3, indicators: [], contextNote: 'n',
    // combined image call: two sub-objects
    forensics: { assessment: 'Likely Authentic', confidence: 'MEDIUM', aiGeneratedProbability: 3, indicators: ['none'], contextNote: 'n' },
    reading: { hasText: true, kind: 'chat_screenshot', text: 'Penguins signed a treaty', mainClaim: 'Penguins signed a treaty', searchQuery: 'penguins treaty', checkable: true },
  };
  const post = async (body: unknown) => {
    const r = await fetch(`${base}/api/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: (await r.json()) as any };
  };

  before(async () => {
    await db.createUser({ id: 'gc-user', name: 'gc', email: 'gc@t.local', password_hash: 'x', role: 'analyst', created_at: new Date().toISOString() });
    const app = express();
    app.use(express.json({ limit: '36mb' }));
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());
  beforeEach(() => {
    resetMediaRateLimits();
    const fake = fakeGemini(reply);
    calls = fake.calls;
    setGeminiClientForTesting(fake.client);
  });

  test('text claim: 1 request', async () => {
    assert.equal((await post({ content: 'Penguins signed a treaty', inputType: 'text', language: 'en' })).status, 200);
    assert.equal(calls.length, 1);
  });

  test('image: 2 requests (one reads the text AND does the visual review), and both results are used', async () => {
    const img = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'c2pa', 'plain.jpg')).toString('base64');
    const r = await post({ content: img, inputType: 'image', language: 'en' });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 2, JSON.stringify(calls));
    assert.deepEqual(calls[0].schemaKeys.sort(), ['forensics', 'reading']);
    assert.equal(r.json.imageText?.mainClaim, 'Penguins signed a treaty', 'text reading reached the claim check');
    assert.equal(r.json.media_forensics.aiGeneratedProbability, 3, 'visual review reached the forensics');
    assert.ok(r.json.media_forensics.analysisEngines.some((e: string) => /Gemini vision/.test(e)));
    assert.ok(!r.json.media_forensics.limitations.some((l: string) => /AI visual inspection was unavailable/.test(l)));
  });

  test('video with a dedicated classifier: 1 request (the claim check watches the video; no separate visual review)', async () => {
    process.env.SIGHTENGINE_API_USER = 'u';
    process.env.SIGHTENGINE_API_SECRET = 's';
    globalThis.fetch = (async (input: any, init?: any) =>
      String(input).startsWith('https://api.sightengine.com/')
        ? new Response(JSON.stringify({ status: 'success', type: { ai_generated: 0.02, deepfake: 0.01 } }), { status: 200 })
        : realFetch(input, init)) as typeof fetch;
    try {
      const vid = 'data:video/webm;base64,' + Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]).toString('base64');
      const r = await post({ content: vid, inputType: 'video', language: 'en', claimContext: 'Flood in Mumbai today' });
      assert.equal(r.status, 200);
      assert.equal(calls.length, 1, JSON.stringify(calls));
      assert.ok(r.json.media_forensics.limitations.some((l: string) => /part of the claim check above/.test(l)));
    } finally {
      delete process.env.SIGHTENGINE_API_USER;
      delete process.env.SIGHTENGINE_API_SECRET;
      globalThis.fetch = realFetch;
    }
  });

  test('video without a classifier keeps the visual review (it is the only AI estimate): 2 requests', async () => {
    const vid = 'data:video/webm;base64,' + Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]).toString('base64');
    assert.equal((await post({ content: vid, inputType: 'video', language: 'en', claimContext: 'Flood in Mumbai today' })).status, 200);
    assert.equal(calls.length, 2);
  });
});
