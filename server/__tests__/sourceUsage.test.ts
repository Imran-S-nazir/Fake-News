import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SourceProfile } from '../../src/types';

// Use a throwaway database so the real truthcheck.db is never touched.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-src-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');

const db = await import('../db');
const { apiRouter } = await import('../routes/api');
const { buildSourceIntelligence } = await import('../sourceUsage');
const { CURATED_SOURCES } = await import('../../src/data/knowledgeBase');

const CURATED: SourceProfile[] = [
  { id: 'src-who', publisher: 'WHO', domain: 'who.int', sourceType: 'Academic / Scientific' },
  { id: 'src-reuters', publisher: 'Reuters', domain: 'reuters.com', sourceType: 'Fact-Checking Organization' },
];

const ev = (url: string, publisher = 'P') => ({ url, publisher });

describe('buildSourceIntelligence', () => {
  const entries = buildSourceIntelligence(
    [
      {
        verdict: 'LIKELY FALSE',
        timestamp: '2026-09-01T00:00:00Z',
        sources: [ev('https://www.who.int/news/x', 'World Health Organization'), ev('https://who.int', 'WHO')] as any,
        contradicting_evidence: [ev('https://who.int/myths'), ev('https://www.britannica.com/a', 'Britannica')] as any,
      },
      {
        verdict: 'LIKELY TRUE',
        timestamp: '2026-12-01T00:00:00Z',
        sources: [ev('https://britannica.com/b', 'britannica.com')] as any,
        supporting_evidence: [ev('https://britannica.com/b', 'Encyclopaedia Britannica'), ev('https://emergency.who.int/z')] as any,
      },
      // Unusable URLs are ignored; an old row with no sources still parses
      { verdict: 'UNVERIFIED', timestamp: '2026-10-01T00:00:00Z', sources: [ev('not a url'), ev('javascript:alert(1)')] as any },
      { verdict: 'OPINION' },
    ],
    CURATED
  );
  const by = (d: string) => entries.find((e) => e.domain === d)!;

  test('counts each verification once per domain, folding www and subdomains into curated sources', () => {
    const who = by('who.int');
    assert.equal(who.curated, true);
    assert.equal(who.usage.citedIn, 2);
    assert.equal(who.usage.contradictingEvidence, 1);
    assert.equal(who.usage.supportingEvidence, 1);
    assert.deepEqual(who.usage.claimVerdicts, { verified: 1, false: 1, misleading: 0, unverified: 0 });
    assert.equal(who.usage.lastCitedAt, '2026-12-01T00:00:00Z');
    assert.equal(who.publisher, 'WHO'); // curated name is kept
  });

  test('adds domains seen only in verifications, named by their most frequent publisher label, with no invented facts', () => {
    const b = by('britannica.com');
    assert.equal(b.curated, false);
    assert.equal(b.sourceType, 'Seen in Verifications');
    assert.equal(b.usage.citedIn, 2);
    assert.equal(b.usage.supportingEvidence, 1);
    assert.equal(b.usage.contradictingEvidence, 1);
    assert.equal(b.foundedYear, undefined);
    assert.equal(b.ifcnSignatory, undefined);
    assert.ok(['Britannica', 'britannica.com', 'Encyclopaedia Britannica'].includes(b.publisher));
  });

  test('keeps uncited curated sources at zero and sorts by citations', () => {
    const r = by('reuters.com');
    assert.equal(r.usage.citedIn, 0);
    assert.equal(r.usage.lastCitedAt, null);
    assert.deepEqual(entries.map((e) => e.domain), ['who.int', 'britannica.com', 'reuters.com']);
  });

  test('curated profiles carry no scores', () => {
    for (const p of CURATED_SOURCES) {
      for (const key of ['reliabilityScore', 'citationQualityScore', 'correctionRateScore', 'primarySourceUsagePercent', 'totalVerifiedClaims', 'monthlyTrend']) {
        assert.ok(!(key in p), `${p.domain} still has ${key}`);
      }
    }
  });
});

describe('GET /api/sources/usage', () => {
  let server: Server;
  let base: string;

  before(async () => {
    await db.getDatabase(); // seeds demo records, whose sources must not be counted
    const result = {
      id: 'real-1',
      verdict: 'LIKELY FALSE',
      claim: 'Secret claim text',
      sources: [ev('https://www.reuters.com/fact-check/abc', 'Reuters')],
      contradicting_evidence: [ev('https://www.reuters.com/fact-check/abc', 'Reuters')],
    };
    await db.saveVerification({
      id: 'real-1', user_id: null, input_type: 'text', input_content: 'Secret claim text', language: 'en', verdict: 'LIKELY FALSE',
      confidence: 'HIGH', claim: 'Secret claim text', summary: 'S', result_json: JSON.stringify(result), created_at: '2026-11-02T00:00:00Z',
    });
    const app = express();
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  after(async () => {
    server.close();
    try {
      (await db.getDatabase()).close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  });

  test('returns real usage only, without claim text', async () => {
    const res = await fetch(`${base}/sources/usage`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const reuters = body.find((e: any) => e.domain === 'reuters.com');
    assert.equal(reuters.usage.citedIn, 1);
    assert.equal(reuters.usage.contradictingEvidence, 1);
    assert.equal(reuters.usage.lastCitedAt, '2026-11-02T00:00:00Z');
    // Demo seed records cite who.int etc.; none of them may count
    assert.equal(body.reduce((n: number, e: any) => n + e.usage.citedIn, 0), 1);
    assert.ok(!JSON.stringify(body).includes('Secret claim text'));
  });

  test('metrics endpoint resolves by domain and returns real usage', async () => {
    const res = await fetch(`${base}/sources/www.reuters.com/metrics`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.domain, 'reuters.com');
    assert.equal(body.usage.citedIn, 1);
    assert.equal('reliabilityIndex' in body, false);
  });
});
