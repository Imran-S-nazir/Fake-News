import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { EvidenceItem } from '../../src/types';

// Throwaway database that already contains the old fabricated demo records, as an upgraded install would.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-honest-'));
const dbFile = path.join(tmpDir, 'test.db');
process.env.TRUTHCHECK_DB_PATH = dbFile;
for (const k of ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'GEMINI_SEARCH_GROUNDING']) delete process.env[k];
{
  const raw = new DatabaseSync(dbFile);
  raw.exec(`CREATE TABLE verifications (id TEXT PRIMARY KEY, user_id TEXT, input_type TEXT NOT NULL, input_content TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en', verdict TEXT NOT NULL, confidence TEXT NOT NULL, claim TEXT NOT NULL, summary TEXT NOT NULL,
    result_json TEXT NOT NULL, created_at TEXT NOT NULL)`);
  const ins = raw.prepare('INSERT INTO verifications VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('tl-ver-101', null, 'text', 'Old seed', 'en', 'LIKELY FALSE', 'HIGH', 'Old seed', 'S', '{}', '2026-08-25T00:00:00Z');
  ins.run('tl-ver-103', null, 'text', 'Old seed 2', 'en', 'LIKELY TRUE', 'HIGH', 'Old seed 2', 'S', '{}', '2026-08-25T00:00:00Z');
  ins.run('real-anon', null, 'text', 'A real anonymous check', 'en', 'UNVERIFIED', 'LOW', 'Real', 'S', '{}', '2026-11-01T00:00:00Z');
  raw.close();
}

const db = await import('../db');
const { verifyWithRAGAndGemini, keepRetrievedEvidence, setGeminiClientForTesting } = await import('../geminiService');
const { apiRouter } = await import('../routes/api');

const ev = (url: string, title = 't'): EvidenceItem => ({
  id: `e-${url}`, title, publisher: 'p', url, finding: 'f', stance: 'CONTRADICTING', sourceTier: 'TIER_3_SECONDARY', credibilityScore: 50,
});

/** Fake Gemini that returns `data`, optionally with Google Search grounding chunks. */
const fakeGemini = (data: any, chunks: Array<{ uri: string; title: string }> = []) =>
  ({
    models: {
      generateContent: async () => ({
        text: JSON.stringify(data),
        candidates: [{ groundingMetadata: { groundingChunks: chunks.map((c) => ({ web: c })) } }],
      }),
    },
  }) as any;

// Text of an old seed record: it used to be replayed as a fresh HIGH-confidence result when the AI was down
const OLD_SEED_TEXT = 'A new government law will ban all social media platforms next month.';

describe('H2: legacy demo records', () => {
  test('are deleted from an existing database on startup; real anonymous checks are kept', async () => {
    await db.getDatabase();
    const raw = new DatabaseSync(dbFile, { readOnly: true });
    const ids = (raw.prepare('SELECT id FROM verifications ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);
    raw.close();
    assert.deepEqual(ids, ['real-anon']);
  });
});

describe('H4: keepRetrievedEvidence', () => {
  const web = ['https://www.snopes.com/fact-check/penguin-treaty/', 'https://apnews.com/article/abc'];
  const grounded = [{ uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/XYZ', domain: 'who.int' }];

  test('keeps exact matches with live search results, using the result URL', () => {
    const { kept, dropped } = keepRetrievedEvidence([ev('https://www.snopes.com/fact-check/penguin-treaty')], web, []);
    assert.equal(dropped, 0);
    assert.equal(kept[0].url, 'https://www.snopes.com/fact-check/penguin-treaty/');
  });

  test('drops invented paths, homepages and look-alikes that were never retrieved', () => {
    const items = [
      ev('https://pib.gov.in/FactCheck/Fake-Social-Media-Ban-Notification'),
      ev('https://apnews.com'),
      ev('https://apnews.com/article/abc-invented'),
      ev('https://evilwho.int/page'),
      ev(''),
      ev('not a url'),
    ];
    const { kept, dropped } = keepRetrievedEvidence(items, web, grounded);
    assert.deepEqual(kept, []);
    assert.equal(dropped, items.length);
  });

  test('evidence on a domain Google Search grounding retrieved points to the retrieved page', () => {
    const { kept } = keepRetrievedEvidence([ev('https://www.who.int/some/guessed/path'), ev('https://emergency.who.int/x')], [], grounded);
    assert.equal(kept.length, 2);
    assert.ok(kept.every((e) => e.url === grounded[0].uri));
  });
});

describe('verification results', () => {
  afterEach(() => setGeminiClientForTesting(null));

  test('H1: with the AI unavailable, an old seed claim gets an honest "not checked" result, not a canned verdict', async () => {
    const r = await verifyWithRAGAndGemini(OLD_SEED_TEXT, 'text');
    assert.equal(r.verdict, 'UNVERIFIED');
    assert.equal(r.confidence, 'LOW');
    assert.equal(r.analysisPerformed, false);
    assert.deepEqual(r.supporting_evidence, []);
    assert.deepEqual(r.contradicting_evidence, []);
    assert.deepEqual(r.sources, []);
    assert.match(r.summary, /Not checked/);
    assert.doesNotMatch(JSON.stringify(r), /pib\.gov\.in|reuters\.com|Evidence Grounded|ifcncodeofprinciples/);
  });

  test('H1: words like "onion" or "I think" no longer produce SATIRE / OPINION without analysis', async () => {
    assert.equal((await verifyWithRAGAndGemini('I think The Onion reported this joke', 'text')).verdict, 'UNVERIFIED');
  });

  test('H4: invented evidence URLs are removed, nothing is promoted to sources, and confidence drops to LOW', async () => {
    setGeminiClientForTesting(
      fakeGemini({
        verdict: 'LIKELY FALSE',
        confidence: 'HIGH',
        claim: OLD_SEED_TEXT,
        summary: 'No such law.',
        contradicting_evidence: [
          { title: 'PIB Fact Check', publisher: 'PIB', url: 'https://pib.gov.in/FactCheck/Fake-Social-Media-Ban-Notification', finding: 'Fake', stance: 'CONTRADICTING' },
          { title: 'Reuters', publisher: 'Reuters', url: 'https://reuters.com', finding: 'No plan', stance: 'CONTRADICTING' },
        ],
      })
    );
    const r = await verifyWithRAGAndGemini(OLD_SEED_TEXT, 'text');
    assert.equal(r.verdict, 'LIKELY FALSE');
    assert.deepEqual(r.contradicting_evidence, []);
    assert.deepEqual(r.sources, []);
    assert.equal(r.confidence, 'LOW');
    assert.ok(r.limitations.some((l) => /2 evidence item\(s\) suggested by the AI were removed/.test(l)));
    assert.ok(r.limitations.some((l) => /confidence is set to LOW/.test(l)));
  });

  test('H4: evidence backed by Google Search grounding is kept and keeps the model\'s confidence', async () => {
    setGeminiClientForTesting(
      fakeGemini(
        {
          verdict: 'LIKELY FALSE',
          confidence: 'HIGH',
          claim: 'c',
          summary: 's',
          contradicting_evidence: [{ title: 'WHO', publisher: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/x', finding: 'f', stance: 'CONTRADICTING' }],
        },
        [{ uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/ABC', title: 'who.int' }]
      )
    );
    const r = await verifyWithRAGAndGemini('Some health claim about water', 'text');
    assert.equal(r.contradicting_evidence.length, 1);
    assert.equal(r.contradicting_evidence[0].url, 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/ABC');
    assert.equal(r.confidence, 'HIGH');
    assert.equal(r.sources.length, 1);
  });

  test('missing model fields get honest defaults (no invented confidence, entities or explanation)', async () => {
    setGeminiClientForTesting(fakeGemini({ verdict: 'UNVERIFIED', claim: 'c' }));
    const r = await verifyWithRAGAndGemini('Something nobody can check', 'text');
    assert.equal(r.confidence, 'LOW');
    assert.deepEqual(r.extractedClaims[0].entities, []);
    assert.match(r.summary, /returned no summary/);
    assert.match(r.ai_explanation, /returned no explanation/);
  });
});

describe('links to internal addresses', () => {
  afterEach(() => setGeminiClientForTesting(null));

  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:3001/api/health', 'http://localhost/admin', 'http://10.0.0.1/']) {
    test(`${url} is refused with a clear message and never sent to the AI`, async () => {
      let aiCalls = 0;
      setGeminiClientForTesting({ models: { generateContent: async () => { aiCalls++; return { text: '{"verdict":"LIKELY TRUE"}' }; } } } as any);
      const r = await verifyWithRAGAndGemini(url, 'url', 'en');
      assert.equal(aiCalls, 0);
      assert.equal(r.verdict, 'UNVERIFIED');
      assert.equal(r.confidence, 'LOW');
      assert.match(r.summary, /private, local or internal network address/);
      assert.ok(r.limitations.some((l) => /could not be downloaded.*private or internal/i.test(l)));
      assert.equal(r.supporting_evidence.length + r.contradicting_evidence.length, 0);
    });
  }
});

describe('API', () => {
  let server: Server;
  let base: string;
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    try {
      (await db.getDatabase()).close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  });

  test('H1: a "not checked" result is returned but never saved or counted in statistics', async () => {
    const before = (await db.getVerificationStats()).totals.total;
    const res = await fetch(`${base}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Unreachable AI test claim', inputType: 'text' }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).analysisPerformed, false);
    assert.equal((await db.getVerificationStats()).totals.total, before);
  });

  test('H3: the evidence search endpoint over past AI answers is gone', async () => {
    const res = await fetch(`${base}/evidence/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'social media ban' }),
    });
    assert.equal(res.status, 404);
  });
});
