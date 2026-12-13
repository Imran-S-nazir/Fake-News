import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-backup-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
process.env.GEMINI_TIMEOUT_MS = '300';
process.env.GEMINI_TOTAL_TIMEOUT_MS = '900';
for (const k of ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'BACKUP_AI_API_KEY', 'BACKUP_AI_MODEL', 'BACKUP_AI_BASE_URL']) delete process.env[k];
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const backup = await import('../backupAi');
const { verifyWithRAGAndGemini, extractClaimsWithAI, setGeminiClientForTesting, resetGeminiModelPauses } = await import('../geminiService');

type Sent = { url: string; body: any; headers: Record<string, string> };
let sent: Sent[] = [];
let geminiCalls = 0;

/** Fake OpenAI-compatible backup that answers with `content` (a JSON string) or a status. */
function backupReplies(content: unknown, status = 200, retryAfter?: string) {
  backup.setBackupTransportForTesting(async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body), headers: init.headers });
    if (status !== 200) return { status, text: '{"error":"x"}', retryAfter };
    return { status, text: JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }) };
  });
}

/** Gemini where every model fails. */
const brokenGemini = () =>
  ({
    models: {
      generateContent: async () => {
        geminiCalls++;
        throw Object.assign(new Error('overloaded'), { status: 500 });
      },
    },
  }) as any;

const VERDICT = { verdict: 'LIKELY FALSE', confidence: 'MEDIUM', claim: 'The claim', summary: 'Backup summary' };

describe('backup AI', () => {
  beforeEach(() => {
    sent = [];
    geminiCalls = 0;
    resetGeminiModelPauses();
    backup.resetBackupAi();
  });
  afterEach(() => {
    setGeminiClientForTesting(null);
    backup.setBackupTransportForTesting(null);
    delete process.env.BACKUP_AI_API_KEY;
    delete process.env.BACKUP_AI_MODEL;
  });

  test('not configured: nothing is sent and a failed Gemini still means "Not checked"', async () => {
    backupReplies(VERDICT);
    setGeminiClientForTesting(brokenGemini());
    const r = await verifyWithRAGAndGemini('Some claim about trains', 'text');
    assert.equal(sent.length, 0);
    assert.equal(r.analysisPerformed, false);
  });

  test('when every Gemini model fails, the backup answers the text check', async () => {
    process.env.BACKUP_AI_API_KEY = 'gsk_test';
    backupReplies(VERDICT);
    setGeminiClientForTesting(brokenGemini());
    const r = await verifyWithRAGAndGemini('Some claim about trains', 'text');
    assert.ok(geminiCalls > 0, 'Gemini is tried first');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(sent[0].headers.authorization, 'Bearer gsk_test');
    assert.equal(sent[0].body.model, 'openai/gpt-oss-120b');
    assert.deepEqual(sent[0].body.response_format, { type: 'json_object' });
    assert.notEqual(r.analysisPerformed, false);
    assert.equal(r.verdict, 'LIKELY FALSE');
    assert.match(r.modelVersion, /backup AI/);
    // No retrieved source backs it, so the usual honesty rule applies
    assert.equal(r.confidence, 'LOW');
  });

  test('when every Gemini model is known to be resting, the backup is asked first and Gemini is not called', async () => {
    process.env.BACKUP_AI_API_KEY = 'gsk_test';
    // First check: every model answers 429 (daily quota used up), which pauses each one; the backup is down too
    setGeminiClientForTesting({ models: { generateContent: async () => { geminiCalls++; throw Object.assign(new Error('quota PerDay'), { status: 429 }); } } } as any);
    backupReplies(VERDICT, 503);
    await extractClaimsWithAI('Warm-up text that rests every model');
    assert.ok(geminiCalls >= 2);
    geminiCalls = 0;
    sent = [];
    backup.resetBackupAi();
    backupReplies({ items: [{ claim: 'c1', entities: [], claimType: 'Historical', verifiability: 'Verifiable' }] });
    const claims = await extractClaimsWithAI('Another text');
    assert.equal(geminiCalls, 0, 'resting models are not called');
    assert.equal(sent.length, 1);
    assert.equal(claims[0].claim, 'c1');
  });

  test('array answers are requested as {"items": [...]} and unwrapped', async () => {
    process.env.BACKUP_AI_API_KEY = 'k';
    backupReplies({ items: [{ claim: 'First', entities: ['X'], claimType: 'Historical', verifiability: 'Verifiable' }, { claim: 'Second', entities: [], claimType: 'Historical', verifiability: 'Verifiable' }] });
    setGeminiClientForTesting(brokenGemini());
    const claims = await extractClaimsWithAI('First thing happened. Second thing happened.');
    assert.deepEqual(claims.map((c) => c.claim), ['First', 'Second']);
    assert.match(sent[0].body.messages[0].content, /"items"/);
  });

  test('requests with an image are never sent to the text-only backup', async () => {
    process.env.BACKUP_AI_API_KEY = 'k';
    backupReplies(VERDICT);
    const r = await backup.backupGenerateJson([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }, { text: 'look' }], { type: 'OBJECT' });
    assert.equal(r, null);
    assert.equal(sent.length, 0);
  });

  test('a 429 pauses the backup; output that is not JSON is ignored', async () => {
    process.env.BACKUP_AI_API_KEY = 'k';
    backupReplies(VERDICT, 429, '120');
    assert.equal(await backup.backupGenerateJson([{ text: 'q' }], { type: 'OBJECT' }), null);
    backupReplies(VERDICT);
    assert.equal(await backup.backupGenerateJson([{ text: 'q' }], { type: 'OBJECT' }), null, 'still paused');
    assert.equal(sent.length, 1);
    backup.resetBackupAi();
    backupReplies('Sorry, I cannot help with that.');
    assert.equal(await backup.backupGenerateJson([{ text: 'q' }], { type: 'OBJECT' }), null);
  });

  test('model and address can be changed in settings', async () => {
    process.env.BACKUP_AI_API_KEY = 'k';
    process.env.BACKUP_AI_MODEL = 'some/other-model';
    process.env.BACKUP_AI_BASE_URL = 'https://openrouter.example/api/v1/';
    backupReplies(VERDICT);
    await backup.backupGenerateJson([{ text: 'q' }], { type: 'OBJECT' });
    assert.equal(sent[0].url, 'https://openrouter.example/api/v1/chat/completions');
    assert.equal(sent[0].body.model, 'some/other-model');
    delete process.env.BACKUP_AI_BASE_URL;
  });
});
