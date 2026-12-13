import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-rumour-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'BACKUP_AI_API_KEY']) delete process.env[k];
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const mem = await import('../rumourMemory');
const { runVerification } = await import('../verification');
const { setGeminiClientForTesting } = await import('../geminiService');
const { clearResultCache } = await import('../resultCache');

const n = mem.normaliseForMatch;
let aiCalls = 0;

/** Fake Gemini: a LIKELY FALSE verdict backed by two retrieved (grounded) sources. */
function debunkingGemini(verdict = 'LIKELY FALSE', confidence = 'HIGH', withEvidence = true) {
  return {
    models: {
      generateContent: async () => {
        aiCalls++;
        return {
          text: JSON.stringify({
            verdict,
            confidence,
            claim: 'RBI is releasing a new Rs 350 note',
            summary: 'RBI has not announced any Rs 350 note.',
            contradicting_evidence: withEvidence
              ? [
                  { title: 'Factly', publisher: 'Factly', url: 'https://factly.in/a', finding: 'No such note', stance: 'CONTRADICTING' },
                  { title: 'RBI', publisher: 'RBI', url: 'https://rbi.org.in/b', finding: 'No notification', stance: 'CONTRADICTING' },
                ]
              : [],
          }),
          candidates: [
            {
              groundingMetadata: {
                groundingChunks: withEvidence
                  ? [
                      { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/F', title: 'factly.in' } },
                      { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/R', title: 'rbi.org.in' } },
                    ]
                  : [],
              },
            },
          ],
        };
      },
    },
  } as any;
}

const ORIGINAL = 'RBI is releasing a new 350 rupee note next month, forward to everyone';
const NEAR_COPY = 'RBI releasing new ₹350 note next month!! Please forward';
const REWORDED = 'Reserve Bank of India will launch a new Rs 350 note from next month. Share with all';

describe('similarity', () => {
  test('copies score high, different claims low, different numbers are pushed apart', () => {
    assert.ok(mem.similarity(n(ORIGINAL), n(NEAR_COPY)) >= 0.88);
    assert.ok(mem.similarity(n(ORIGINAL), n(REWORDED)) >= 0.55);
    assert.ok(mem.similarity(n(ORIGINAL), n('RBI keeps repo rate unchanged at 6.5 percent')) < 0.3);
    const fiveHundred = mem.similarity(n(ORIGINAL), n('RBI is releasing a new 500 rupee note next month, forward to everyone'));
    assert.ok(fiveHundred < 0.55, `350 vs 500 note scored ${fiveHundred}`);
  });

  test('same-template rumours (free laptop vs free scooty) are never reused for each other', () => {
    const s = mem.similarity(
      n('Government will give free laptop to all students who register before 31 March'),
      n('Government will give free scooty to all girls who register before 31 March'),
    );
    assert.ok(s < mem.reuseThreshold(), `scored ${s}`);
  });

  test('normalising removes links, punctuation and filler words, and unifies currency', () => {
    assert.equal(n('Forward to ALL!!! ₹350 note https://x.y/z'), 'rs 350 note');
  });
});

describe('rumour memory in the verification pipeline', () => {
  beforeEach(async () => {
    aiCalls = 0;
    await clearResultCache();
  });
  afterEach(() => setGeminiClientForTesting(null));

  test('a debunk is remembered; a near-identical copy is answered instantly without the AI', async () => {
    setGeminiClientForTesting(debunkingGemini());
    const first = await runVerification(ORIGINAL, 'text', 'en');
    assert.equal(first.result.verdict, 'LIKELY FALSE');
    assert.equal(first.result.rumourMatch, undefined);
    assert.equal(aiCalls, 1);

    const second = await runVerification(NEAR_COPY, 'text', 'en');
    assert.equal(aiCalls, 1, 'no new AI call');
    assert.equal(second.cached, true);
    assert.equal(second.result.verdict, 'LIKELY FALSE');
    assert.equal(second.result.rumourMatch?.reused, true);
    assert.ok(second.result.rumourMatch!.similarity >= 0.88);
    assert.equal(second.result.inputContent, NEAR_COPY, 'shows the new message, not the remembered one');
    assert.notEqual(second.result.id, first.result.id);
    assert.match(second.result.limitations[0], /Answered from rumour memory/);
    assert.equal(second.result.rumourMatch?.source?.url, 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/F');
  });

  test('a reworded version gets its own fresh check plus a "seen before" note', async () => {
    setGeminiClientForTesting(debunkingGemini());
    const r = await runVerification(REWORDED, 'text', 'en');
    assert.equal(aiCalls, 1, 'a fresh check ran');
    assert.equal(r.result.rumourMatch?.reused, false);
    assert.equal(r.result.rumourMatch?.verdict, 'LIKELY FALSE');
  });

  test('Re-check (fresh) always runs a new analysis', async () => {
    setGeminiClientForTesting(debunkingGemini());
    const r = await runVerification(NEAR_COPY, 'text', 'en', undefined, { fresh: true });
    assert.equal(aiCalls, 1);
    assert.notEqual(r.result.rumourMatch?.reused, true);
  });

  test('another language does not reuse an English answer', async () => {
    setGeminiClientForTesting(debunkingGemini());
    const r = await runVerification(NEAR_COPY, 'text', 'hi');
    assert.equal(aiCalls, 1);
    assert.equal(r.result.rumourMatch, undefined);
  });

  test('weak or unsupported results are not remembered (no private messages, no guesses)', async () => {
    const PRIVATE = 'My neighbour Ramesh Kumar from Sector 9 borrowed money and never returned it to anyone';
    setGeminiClientForTesting(debunkingGemini('LIKELY FALSE', 'HIGH', false)); // no evidence -> LOW
    await runVerification(PRIVATE, 'text', 'en');
    setGeminiClientForTesting(debunkingGemini('LIKELY TRUE', 'HIGH'));
    await runVerification('Chandrayaan 3 landed near the lunar south pole in August 2023 says ISRO', 'text', 'en');
    aiCalls = 0;
    await clearResultCache();
    setGeminiClientForTesting(debunkingGemini());
    const again = await runVerification(PRIVATE + '!', 'text', 'en');
    assert.equal(aiCalls, 1, 'nothing was remembered, so the AI ran');
    assert.equal(again.result.rumourMatch, undefined);
  });

  test('red flags are added to every result, also when the AI could not run', async () => {
    setGeminiClientForTesting(null);
    const r = await runVerification('URGENT!!! Forward to all your groups: free recharge for everyone before midnight', 'text', 'en');
    assert.equal(r.result.analysisPerformed, false);
    const kinds = (r.result.redFlags || []).map((f) => f.kind);
    assert.ok(kinds.includes('urgency') && kinds.includes('chain_forward') && kinds.includes('free_money'), kinds.join(','));
  });

  test('isRememberable needs a confident debunk with real sources', () => {
    const base: any = {
      inputType: 'text', verdict: 'LIKELY FALSE', confidence: 'HIGH', analysisPerformed: true,
      contradicting_evidence: [{ url: 'u', publisher: 'p', factChecker: 'Factly' }], supporting_evidence: [],
    };
    assert.equal(mem.isRememberable(base), true);
    assert.equal(mem.isRememberable({ ...base, confidence: 'LOW' }), false);
    assert.equal(mem.isRememberable({ ...base, verdict: 'LIKELY TRUE' }), false);
    assert.equal(mem.isRememberable({ ...base, inputType: 'image' }), false);
    assert.equal(mem.isRememberable({ ...base, contradicting_evidence: [{ url: 'u', publisher: 'blog' }] }), false, 'one non-fact-checker source is not enough');
    assert.equal(mem.isRememberable({ ...base, cachedFrom: '2026-01-01' }), false);
  });
});
