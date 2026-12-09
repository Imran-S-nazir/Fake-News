import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

// Use a throwaway database so the real truthcheck.db is never touched.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-bm-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');

const db = await import('../db');
const { generateToken, initAuthSecret } = await import('../authService');
await initAuthSecret();
const { authRouter } = await import('../routes/auth');
const { apiRouter } = await import('../routes/api');

const now = new Date().toISOString();
async function makeUser(id: string) {
  await db.createUser({ id, name: id, email: `${id}@test.local`, password_hash: 'x', role: 'analyst', created_at: now });
  return generateToken({ userId: id, email: `${id}@test.local`, role: 'analyst' });
}
async function makeVerification(id: string, userId: string | null, claim = `Claim ${id}`) {
  const result = { id, inputType: 'text', inputContent: claim, language: 'en', verdict: 'LIKELY FALSE', confidence: 'HIGH', claim, summary: `Summary ${id}`, timestamp: now };
  await db.saveVerification({
    id, user_id: userId, input_type: 'text', input_content: claim, language: 'en', verdict: 'LIKELY FALSE',
    confidence: 'HIGH', claim, summary: result.summary, result_json: JSON.stringify(result), created_at: now,
  });
}

describe('bookmarks API', () => {
  let server: Server;
  let base: string;
  let alice: string;
  let bob: string;

  before(async () => {
    alice = await makeUser('alice');
    bob = await makeUser('bob');
    await makeVerification('alice-private', 'alice');
    await makeVerification('bob-private', 'bob', 'Bob secret claim');
    await makeVerification('tl-ver-101', null);

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    app.use('/api', apiRouter);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows may still hold the SQLite file open; the OS temp dir is cleaned eventually
    }
  });

  const call = async (method: string, url: string, token?: string, body?: unknown) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const list = async (token: string) => (await call('GET', '/api/auth/bookmarks', token)).body.bookmarks as any[];

  test('save, list (with full result + bookmark fields) and remove own bookmark', async () => {
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'alice-private', notes: 'check later' })).status, 200);
    let items = await list(alice);
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'alice-private');
    assert.equal(items[0].claim, 'Claim alice-private');
    assert.equal(items[0].notes, 'check later');
    assert.ok(items[0].bookmarkId && items[0].bookmarkedAt);

    // Saving again updates the note instead of creating a duplicate
    await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'alice-private', notes: 'updated' });
    items = await list(alice);
    assert.equal(items.length, 1);
    assert.equal(items[0].notes, 'updated');

    assert.deepEqual((await call('DELETE', '/api/auth/bookmarks/alice-private', alice)).body, { success: true });
    assert.deepEqual(await list(alice), []);
  });

  test('records without an owner (anonymous checks) cannot be bookmarked', async () => {
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'tl-ver-101' })).status, 404);
    assert.deepEqual(await list(alice), []);
  });

  test("bookmarking another user's private verification is refused (no data leak)", async () => {
    const res = await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'bob-private' });
    assert.equal(res.status, 404);
    assert.ok(!JSON.stringify(await list(alice)).includes('Bob secret claim'));
  });

  test('rows saved before the ownership check never expose the other user\'s result', async () => {
    await db.addBookmark('alice', 'bob-private'); // simulate a row created by the old, unchecked endpoint
    const items = await list(alice);
    assert.ok(!items.some((b) => b.id === 'bob-private'));
    assert.ok(!JSON.stringify(items).includes('Bob secret claim'));
  });

  test('bookmarking a missing ID or invalid payload is refused', async () => {
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'does-not-exist' })).status, 404);
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, {})).status, 400);
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, { verificationId: 42 })).status, 400);
    assert.equal((await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'tl-ver-101', notes: 'x'.repeat(1001) })).status, 400);
  });

  test('signed-out requests get 401', async () => {
    assert.equal((await call('GET', '/api/auth/bookmarks')).status, 401);
    assert.equal((await call('POST', '/api/auth/bookmarks', undefined, { verificationId: 'tl-ver-101' })).status, 401);
    assert.equal((await call('DELETE', '/api/auth/bookmarks/tl-ver-101')).status, 401);
  });

  test('deleting a verification removes its bookmarks; re-saving a verification keeps them', async () => {
    await makeVerification('temp-1', 'bob');
    await makeVerification('temp-2', 'bob');
    await call('POST', '/api/auth/bookmarks', bob, { verificationId: 'temp-1' });
    await call('POST', '/api/auth/bookmarks', bob, { verificationId: 'temp-2' });

    await makeVerification('temp-2', 'bob', 'Re-saved claim'); // upsert must not drop the bookmark
    assert.deepEqual((await list(bob)).map((b) => b.id).sort(), ['temp-1', 'temp-2']);

    assert.equal((await call('DELETE', '/api/history/temp-1', bob)).status, 200);
    assert.deepEqual((await list(bob)).map((b) => b.id), ['temp-2']);

    await call('DELETE', '/api/history', bob);
    assert.deepEqual(await list(bob), []);
    const orphans = (await (await db.getDatabase()).execute("SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = 'bob'")).rows[0];
    assert.equal(Number(orphans.c), 0);
  });

  test('IDs with special characters are handled in the DELETE URL', async () => {
    await makeVerification('odd/id?x=1', 'alice');
    await call('POST', '/api/auth/bookmarks', alice, { verificationId: 'odd/id?x=1' });
    assert.deepEqual((await call('DELETE', `/api/auth/bookmarks/${encodeURIComponent('odd/id?x=1')}`, alice)).body, { success: true });
  });
});
