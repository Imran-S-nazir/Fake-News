import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// Use a throwaway database so the real truthcheck.db is never touched.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-stats-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');

const db = await import('../db');
const { apiRouter } = await import('../routes/api');

async function save(id: string, verdict: string, createdAt: string, userId: string | null = null) {
  await db.saveVerification({
    id, user_id: userId, input_type: 'text', input_content: `Claim ${id}`, language: 'en', verdict,
    confidence: 'HIGH', claim: `Claim ${id}`, summary: 'S', result_json: '{}', created_at: createdAt,
  });
}

describe('verification stats', () => {
  const NOW = new Date('2026-12-15T10:00:00Z');

  before(async () => {
    await db.getDatabase(); // seeds the pre-indexed demo records, which must not be counted
    for (const id of ['user-1', 'user-2']) {
      await db.createUser({ id, name: id, email: `${id}@test.local`, password_hash: 'x', role: 'analyst', created_at: NOW.toISOString() });
    }
    await save('a', 'LIKELY TRUE', '2026-12-02T09:00:00Z', 'user-1');
    await save('b', 'LIKELY TRUE', '2026-11-20T09:00:00Z');
    await save('c', 'LIKELY FALSE', '2026-11-21T09:00:00Z', 'user-2');
    await save('d', 'MANIPULATED MEDIA', '2026-10-05T09:00:00Z');
    await save('e', 'MISLEADING', '2026-07-01T00:00:00Z');
    await save('f', 'PARTIALLY TRUE', '2026-12-01T00:00:00Z');
    await save('g', 'SATIRE', '2026-12-03T00:00:00Z');
    await save('h', 'UNVERIFIED', '2026-05-31T23:59:59Z'); // older than the 6-month window: totals only
  });

  test('totals bucket every real verdict across all users and skip seed data', async () => {
    const { totals } = await db.getVerificationStats(NOW);
    assert.deepEqual(totals, { total: 8, verified: 2, false: 2, misleading: 2, unverified: 2 });
  });

  test('monthly covers the last six months, oldest first, zero-filled', async () => {
    const { monthly } = await db.getVerificationStats(NOW);
    assert.deepEqual(monthly.map((m) => m.month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    assert.equal(monthly[0].label, 'Jul');
    assert.deepEqual(monthly[0], { month: '2026-07', label: 'Jul', verified: 0, false: 0, misleading: 1, unverified: 0 });
    assert.deepEqual(monthly[1], { month: '2026-08', label: 'Aug', verified: 0, false: 0, misleading: 0, unverified: 0 });
    assert.deepEqual(monthly[3], { month: '2026-10', label: 'Oct', verified: 0, false: 1, misleading: 0, unverified: 0 });
    assert.deepEqual(monthly[4], { month: '2026-11', label: 'Nov', verified: 1, false: 1, misleading: 0, unverified: 0 });
    assert.deepEqual(monthly[5], { month: '2026-12', label: 'Dec', verified: 1, false: 0, misleading: 1, unverified: 1 });
  });

  describe('GET /api/stats', () => {
    let server: Server;
    before(async () => {
      const app = express();
      app.use('/api', apiRouter);
      server = app.listen(0);
      await new Promise((r) => server.once('listening', r));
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

    test('returns counts only, with no claim content', async () => {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/api/stats`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.totals.total, 8);
      assert.equal(body.monthly.length, 6);
      assert.ok(!JSON.stringify(body).includes('Claim '));
    });
  });
});
