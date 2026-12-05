import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Small limits so the tests run in about a second each.
process.env.GEMINI_TIMEOUT_MS = '200';
process.env.GEMINI_TOTAL_TIMEOUT_MS = '700';
delete process.env.GEMINI_API_KEY;

const { verifyWithRAGAndGemini, extractClaimsWithAI, setGeminiClientForTesting } = await import('../geminiService');

type Call = { model: string; grounded: boolean; signal?: AbortSignal };
let calls: Call[] = [];

function fakeClient(handler: (call: Call) => Promise<any>) {
  return {
    models: {
      generateContent: (req: any) => {
        const call = { model: req.model, grounded: !!req.config?.tools, signal: req.config?.abortSignal };
        calls.push(call);
        return handler(call);
      },
    },
  } as any;
}
const hangForever = () => new Promise<never>(() => {});
const reply = (data: unknown) => Promise.resolve({ text: JSON.stringify(data), candidates: [] });
const VERDICT = { verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'Fake claim', summary: 'Model summary' };

// Unique wording so no knowledge-base record matches and the offline fallback is used.
const CLAIM = 'Qorvex lunar spaghetti treaty signed by penguins yesterday';

describe('Gemini time limits', () => {
  beforeEach(() => {
    calls = [];
  });
  afterEach(() => setGeminiClientForTesting(null));

  test('a hanging Gemini call no longer hangs the verification', async () => {
    setGeminiClientForTesting(fakeClient(hangForever));
    const started = Date.now();
    const result = await verifyWithRAGAndGemini(CLAIM, 'text');
    const elapsed = Date.now() - started;

    assert.ok(elapsed < 1500, `took ${elapsed} ms; total limit is 700 ms`);
    assert.equal(result.verdict, 'UNVERIFIED');
    assert.match(result.summary, /did not respond in time/);
    assert.ok(result.limitations.some((l) => /timed out/.test(l)));
    assert.ok(calls.length >= 2, 'should have tried grounded then ungrounded');
    assert.ok(calls.every((c) => c.signal?.aborted), 'every timed-out request is aborted');
  });

  test('the time limit holds even if the SDK ignores the abort signal', async () => {
    // Resolves only after 5 s regardless of abort
    setGeminiClientForTesting(fakeClient(() => new Promise((r) => setTimeout(() => r({ text: '{}' }), 5000).unref())));
    const started = Date.now();
    await extractClaimsWithAI(CLAIM);
    assert.ok(Date.now() - started < 1500);
  });

  test('a normal fast response is used unchanged', async () => {
    setGeminiClientForTesting(fakeClient(() => reply(VERDICT)));
    const result = await verifyWithRAGAndGemini(CLAIM, 'text');
    assert.equal(result.verdict, 'LIKELY FALSE');
    assert.equal(result.summary, 'Model summary');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].grounded, true);
    assert.match(result.modelVersion, /web-grounded/);
  });

  test('slow grounded search falls back to an ungrounded answer, without disabling search for later requests', async () => {
    setGeminiClientForTesting(fakeClient((c) => (c.grounded ? hangForever() : reply(VERDICT))));
    const result = await verifyWithRAGAndGemini(CLAIM, 'text');
    assert.equal(result.verdict, 'LIKELY FALSE');
    assert.doesNotMatch(result.modelVersion, /web-grounded/);
    assert.deepEqual(calls.map((c) => c.grounded), [true, false]);

    calls = [];
    setGeminiClientForTesting(fakeClient(() => reply(VERDICT)));
    await verifyWithRAGAndGemini(CLAIM, 'text');
    assert.equal(calls[0].grounded, true, 'next request still tries web search first');
  });

  test('an API error that is not a timeout keeps the original "unavailable" wording', async () => {
    setGeminiClientForTesting(fakeClient(() => Promise.reject(Object.assign(new Error('quota'), { status: 429 }))));
    const result = await verifyWithRAGAndGemini(CLAIM, 'text');
    assert.equal(result.verdict, 'UNVERIFIED');
    assert.match(result.summary, /currently unavailable/);
  });
});
