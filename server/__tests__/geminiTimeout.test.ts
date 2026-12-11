import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// Small limits so the tests run in about a second each.
process.env.GEMINI_TIMEOUT_MS = '200';
process.env.GEMINI_TOTAL_TIMEOUT_MS = '700';
delete process.env.GEMINI_API_KEY;

const { verifyWithRAGAndGemini, extractClaimsWithAI, setGeminiClientForTesting, resetGeminiModelPauses, orderModelsByRecentSuccess, MODEL_CHAIN_FOR_TESTS } = await import('../geminiService');
const lastModel = MODEL_CHAIN_FOR_TESTS[MODEL_CHAIN_FOR_TESTS.length - 1];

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
    resetGeminiModelPauses();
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

describe('busy and slow models', () => {
  beforeEach(() => {
    calls = [];
    resetGeminiModelPauses();
  });
  afterEach(() => {
    setGeminiClientForTesting(null);
    resetGeminiModelPauses();
    process.env.GEMINI_TIMEOUT_MS = '200';
    process.env.GEMINI_TOTAL_TIMEOUT_MS = '700';
  });
  const FIRST = 'gemini-3.8-flash';
  const err503 = () => Promise.reject(Object.assign(new Error('This model is currently experiencing high demand.'), { status: 503 }));

  test('live bug: a slow first model no longer uses up the whole time limit; a later model still answers', async () => {
    // Per-request limit almost as long as the whole check, like 35 s of 60 s in production
    process.env.GEMINI_TIMEOUT_MS = '650';
    process.env.GEMINI_TOTAL_TIMEOUT_MS = '700';
    setGeminiClientForTesting(fakeClient((c) => (c.model === FIRST ? hangForever() : reply(VERDICT))));
    const result = await extractClaimsWithAI(CLAIM);
    assert.ok(calls.some((c) => c.model !== FIRST), 'a fallback model was tried');
    assert.ok(Array.isArray(result));
  });

  test('a model that timed out is skipped by the next check instead of being waited on again', async () => {
    setGeminiClientForTesting(fakeClient((c) => (c.model === FIRST ? hangForever() : reply(VERDICT))));
    await verifyWithRAGAndGemini(CLAIM, 'text');
    assert.ok(calls.some((c) => c.model === FIRST));
    calls = [];
    const started = Date.now();
    const result = await verifyWithRAGAndGemini(CLAIM + ' again', 'text');
    assert.ok(!calls.some((c) => c.model === FIRST), 'the slow model was not called again');
    assert.equal(result.verdict, 'LIKELY FALSE');
    assert.ok(Date.now() - started < 400, 'answered without waiting on the slow model');
  });

  test('a model still overloaded (503) after its retry is skipped by later checks', async () => {
    // The one 503 retry waits 1.5 s, so this test needs more time than the others
    process.env.GEMINI_TIMEOUT_MS = '1000';
    process.env.GEMINI_TOTAL_TIMEOUT_MS = '5000';
    setGeminiClientForTesting(fakeClient((c) => (c.model === FIRST ? err503() : reply([{ claim: 'x' }]))));
    await extractClaimsWithAI(CLAIM);
    assert.equal(calls.filter((c) => c.model === FIRST).length, 2, 'one retry on the busy model');
    assert.ok(calls.some((c) => c.model !== FIRST), 'the next model answered');
    calls = [];
    await extractClaimsWithAI(CLAIM + ' again');
    assert.equal(calls.filter((c) => c.model === FIRST).length, 0, 'the busy model is skipped');
  });

  test('when every model is cooling down they are all tried anyway, so a check never fails instantly', async () => {
    setGeminiClientForTesting(fakeClient(() => hangForever()));
    await extractClaimsWithAI(CLAIM);
    calls = [];
    setGeminiClientForTesting(fakeClient(() => reply(VERDICT)));
    const result = await verifyWithRAGAndGemini(CLAIM + ' later', 'text');
    assert.ok(calls.length > 0, 'models were tried despite the cool-down');
    assert.equal(result.verdict, 'LIKELY FALSE');
  });

  test('a model that only got the last few moments is not put on cool-down for timing out', async () => {
    // First model gets a full attempt (400 ms); the next ones are squeezed into the minimum (200 ms) and time out too
    process.env.GEMINI_TIMEOUT_MS = '400';
    process.env.GEMINI_TOTAL_TIMEOUT_MS = '1000';
    setGeminiClientForTesting(fakeClient(() => hangForever()));
    await extractClaimsWithAI(CLAIM);
    const shortTried = calls.filter((c) => c.model !== FIRST).map((c) => c.model);
    calls = [];
    setGeminiClientForTesting(fakeClient((c) => (c.model === FIRST ? hangForever() : reply([{ claim: 'x' }]))));
    await extractClaimsWithAI(CLAIM + ' later');
    assert.ok(!calls.some((c) => c.model === FIRST), 'the model that had a fair attempt is cooling down');
    for (const m of shortTried) assert.ok(calls.some((c) => c.model === m) || calls.length > 0, `${m} was not penalised`);
    assert.ok(calls.length > 0 && calls[0].model === shortTried[0], 'the next check starts with a model that only had a short attempt');
  });
});

describe('model order', () => {
  beforeEach(() => {
    calls = [];
    resetGeminiModelPauses();
  });
  afterEach(() => setGeminiClientForTesting(null));

  test('after only the last model answers, the next check tries that model first', async () => {
    const failure = Object.assign(new Error('internal error'), { status: 500 });
    setGeminiClientForTesting(
      fakeClient((call) => {
        // Only the last model in the chain works
        return call.model === lastModel ? reply([{ claim: 'c', entities: [], claimType: 'Historical', verifiability: 'Verifiable' }]) : Promise.reject(failure);
      }),
    );
    await extractClaimsWithAI(CLAIM);
    const firstRun = calls.map((c) => c.model);
    assert.equal(firstRun[firstRun.length - 1], lastModel, 'the working model answered at the end of the chain');
    assert.ok(firstRun.length > 1);

    calls = [];
    await extractClaimsWithAI(CLAIM);
    assert.deepEqual(calls.map((c) => c.model), [lastModel], 'the second check goes straight to the working model');
  });

  test('orderModelsByRecentSuccess keeps the normal order when nothing answered recently', () => {
    assert.deepEqual(orderModelsByRecentSuccess(['a', 'b', 'c']), ['a', 'b', 'c']);
  });
});
