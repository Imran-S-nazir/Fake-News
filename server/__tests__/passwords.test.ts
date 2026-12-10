import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-pw-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
delete process.env.TURSO_DATABASE_URL;

const db = await import('../db');
const auth = await import('../authService');
await auth.initAuthSecret();
const { authRouter } = await import('../routes/auth');

/** A hash exactly as the old code made it: hex salt text, 10,000 rounds, "salt:hash". */
function legacyHash(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex')}`;
}

describe('password hashing', () => {
  test('new hashes use PBKDF2-SHA512 with 210,000 rounds and a unique salt', async () => {
    const a = await auth.hashPassword('correct horse');
    const b = await auth.hashPassword('correct horse');
    assert.match(a, /^pbkdf2-sha512\$210000\$[\w-]+\$[\w-]+$/);
    assert.notEqual(a, b);
    assert.equal(auth.PASSWORD_HASH_ITERATIONS >= 210_000, true);
  });

  test('the right password verifies and a wrong one does not', async () => {
    const h = await auth.hashPassword('correct horse');
    assert.equal(await auth.verifyPassword('correct horse', h), true);
    assert.equal(await auth.verifyPassword('correct hors', h), false);
    assert.equal(auth.needsRehash(h), false);
  });

  test('old 10,000-round hashes still verify and are marked for upgrade', async () => {
    const h = legacyHash('old-pass-123');
    assert.equal(await auth.verifyPassword('old-pass-123', h), true);
    assert.equal(await auth.verifyPassword('wrong', h), false);
    assert.equal(auth.needsRehash(h), true);
  });

  test('a hash with fewer rounds than today is marked for upgrade', async () => {
    const weak = await auth.hashPassword('pw', 1000);
    assert.equal(await auth.verifyPassword('pw', weak), true);
    assert.equal(auth.needsRehash(weak), true);
  });

  test('broken or tampered hashes never verify', async () => {
    const good = await auth.hashPassword('pw');
    const [scheme, , salt, hash] = good.split('$');
    for (const bad of ['', 'x', 'abc:', ':abc', 'zz:zz', `${scheme}$abc$${salt}$${hash}`, `${scheme}$999999999$${salt}$${hash}`,
      `${scheme}$210000$${salt}$`, `${scheme}$210000$${salt}$${hash}$extra`, 'a:b:c']) {
      assert.equal(await auth.verifyPassword('pw', bad), false, `accepted: ${bad}`);
    }
  });
});

describe('login with stored hashes', () => {
  let server: Server;
  let base: string;

  before(() => {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  const login = (email: string, password: string) =>
    fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });

  test('registration stores the new format', async () => {
    const r = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'New', email: 'new@test.local', password: 'new-pass-123' }),
    });
    assert.equal(r.status, 201);
    const row = await db.findUserByEmail('new@test.local');
    assert.match(row!.password_hash, /^pbkdf2-sha512\$210000\$/);
    assert.equal((await login('new@test.local', 'new-pass-123')).status, 200);
  });

  test('an existing account with an old hash logs in and its hash is upgraded', async () => {
    const old = legacyHash('old-pass-123');
    await db.createUser({ id: 'old-user', name: 'Old', email: 'old@test.local', password_hash: old, role: 'r', created_at: new Date().toISOString() });

    assert.equal((await login('old@test.local', 'wrong-pass')).status, 401);
    assert.equal((await db.findUserById('old-user'))!.password_hash, old, 'a failed login must not change the hash');

    assert.equal((await login('old@test.local', 'old-pass-123')).status, 200);
    const upgraded = (await db.findUserById('old-user'))!.password_hash;
    assert.match(upgraded, /^pbkdf2-sha512\$210000\$/);

    assert.equal((await login('old@test.local', 'old-pass-123')).status, 200, 'still logs in after the upgrade');
    assert.equal((await login('old@test.local', 'wrong-pass')).status, 401);
  });

  test('an unknown email gets the same answer as a wrong password', async () => {
    const r = await login('nobody@test.local', 'whatever-123');
    assert.equal(r.status, 401);
    assert.equal((await r.json()).error, 'Invalid email or password.');
  });
});
