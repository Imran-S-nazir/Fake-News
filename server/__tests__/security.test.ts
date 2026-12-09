import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// Throwaway database; JWT_SECRET is unset so the generated-secret path is tested.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-sec-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
delete process.env.JWT_SECRET;

const db = await import('../db');
const auth = await import('../authService');
await auth.initAuthSecret();
const { authRouter } = await import('../routes/auth');
const { apiRouter } = await import('../routes/api');

const now = new Date().toISOString();

/** Signs a token the way the OLD code did, with the formerly built-in public secret. */
function forgeWithOldDefault(userId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ userId, email: 'x@y.z', role: 'x', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  const sig = crypto.createHmac('sha256', 'truthcheck-secure-auth-secret-key-2026').update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

async function save(id: string, userId: string | null, claim: string) {
  await db.saveVerification({
    id, user_id: userId, input_type: 'text', input_content: claim, language: 'en', verdict: 'LIKELY FALSE',
    confidence: 'HIGH', claim, summary: 'S', result_json: JSON.stringify({ id, claim, verdict: 'LIKELY FALSE' }), created_at: now,
  });
}

describe('S1: login token secret', () => {
  test('a token signed with the old public default secret is rejected', () => {
    assert.equal(auth.verifyToken(forgeWithOldDefault('usr-demo-analyst')), null);
  });

  test('tokens issued by the server still verify, and the generated secret is stored for restarts', async () => {
    const token = auth.generateToken({ userId: 'u1', email: 'u1@x.y', role: 'r' });
    assert.equal(auth.verifyToken(token)?.userId, 'u1');
    const stored = await db.getOrCreateSetting('jwt_secret', () => 'should-not-be-used');
    assert.ok(stored.length >= 32);
    assert.notEqual(stored, 'should-not-be-used');
  });

  test('a tampered token is rejected', () => {
    const token = auth.generateToken({ userId: 'u1', email: 'u1@x.y', role: 'r' });
    const [h, , s] = token.split('.');
    const evilBody = Buffer.from(JSON.stringify({ userId: 'admin', email: 'a', role: 'r', exp: 9999999999 })).toString('base64url');
    assert.equal(auth.verifyToken(`${h}.${evilBody}.${s}`), null);
  });
});

describe('S3: no demo account', () => {
  test('the server has no demo-account seeding and no demo user exists', async () => {
    assert.equal('seedDemoUserIfNeeded' in auth, false);
    assert.equal(await db.findUserByEmail('analyst@truthcheck.org'), undefined);
  });
});

describe('S2 + S4: who can read a verification', () => {
  let server: Server;
  let base: string;
  let alice: string;

  before(async () => {
    await db.createUser({ id: 'alice', name: 'alice', email: 'alice@test.local', password_hash: 'x', role: 'r', created_at: now });
    await db.createUser({ id: 'bob', name: 'bob', email: 'bob@test.local', password_hash: 'x', role: 'r', created_at: now });
    alice = auth.generateToken({ userId: 'alice', email: 'alice@test.local', role: 'r' });
    await save('bob-private', 'bob', 'Bob secret claim');
    await save('anon-check', null, 'Anonymous secret claim');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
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

  const get = (url: string, token?: string) => fetch(`${base}${url}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

  test("GET /analysis/:id hides other users' and anonymous records (404, same as missing)", async () => {
    assert.equal((await get('/analysis/bob-private')).status, 404);
    assert.equal((await get('/analysis/bob-private', alice)).status, 404);
    assert.equal((await get('/analysis/anon-check')).status, 404);
    assert.equal((await get('/analysis/anon-check', alice)).status, 404);
    assert.equal((await get('/analysis/does-not-exist')).status, 404);
  });

  test("GET /analysis/:id serves only the owner's own records", async () => {
    const bob = auth.generateToken({ userId: 'bob', email: 'bob@test.local', role: 'r' });
    const res = await get('/analysis/bob-private', bob);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).claim, 'Bob secret claim');
  });

  test('a forged old-default token cannot read a private record', async () => {
    assert.equal((await get('/analysis/bob-private', forgeWithOldDefault('bob'))).status, 404);
  });

  test("anonymous GET /history is empty: no demo records, never other people's anonymous checks", async () => {
    const body = await (await get('/history')).json();
    assert.deepEqual(body.history, []);
  });

  test('anonymous checks cannot be bookmarked by anyone', async () => {
    const res = await fetch(`${base}/auth/bookmarks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice}` },
      body: JSON.stringify({ verificationId: 'anon-check' }),
    });
    assert.equal(res.status, 404);
  });
});
