import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-login-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
delete process.env.TURSO_DATABASE_URL;
process.env.LOGIN_FAILURES_PER_EMAIL = '3';
process.env.LOGIN_FAILURES_PER_IP = '5';
process.env.REGISTRATIONS_PER_IP_PER_HOUR = '2';

const guard = await import('../loginGuard');
const { authRouter } = await import('../routes/auth');

describe('login limiter (unit)', () => {
  beforeEach(() => guard.resetLoginLimits());

  test('an e-mail is locked after the allowed failures, then unlocks after 15 minutes', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) {
      assert.equal(guard.loginLockedFor('a@x.y', `10.0.0.${i}`, t0 + i), 0);
      guard.recordLoginFailure('a@x.y', `10.0.0.${i}`, t0 + i);
    }
    const wait = guard.loginLockedFor('A@X.Y ', '10.9.9.9', t0 + 10); // same e-mail, any case or spacing, any network
    assert.ok(wait > 14 * 60 && wait <= 15 * 60, `wait ${wait}`);
    assert.equal(guard.loginLockedFor('other@x.y', '10.9.9.9', t0 + 10), 0, 'other e-mails are not affected');
    assert.equal(guard.loginLockedFor('a@x.y', '10.9.9.9', t0 + 15 * 60_000 + 1), 0);
  });

  test('a network address is locked after the allowed failures across many e-mails', () => {
    for (let i = 0; i < 5; i++) guard.recordLoginFailure(`u${i}@x.y`, '10.1.1.1');
    assert.ok(guard.loginLockedFor('new@x.y', '10.1.1.1') > 0);
    assert.equal(guard.loginLockedFor('new@x.y', '10.1.1.2'), 0);
  });

  test('a successful login clears the e-mail count but not the network count', () => {
    guard.recordLoginFailure('b@x.y', '10.2.2.2');
    guard.recordLoginFailure('b@x.y', '10.2.2.2');
    guard.recordLoginSuccess('B@x.y');
    guard.recordLoginFailure('b@x.y', '10.2.2.2');
    guard.recordLoginFailure('b@x.y', '10.2.2.2');
    assert.equal(guard.loginLockedFor('b@x.y', '10.3.3.3'), 0, 'only 2 failures since the success');
    guard.recordLoginFailure('b@x.y', '10.2.2.2');
    assert.ok(guard.loginLockedFor('c@x.y', '10.2.2.2') > 0, 'network count kept: 5 failures');
  });

  test('registrations are limited per network address per hour', () => {
    const t0 = 5_000_000;
    assert.equal(guard.takeRegistrationSlot('10.4.4.4', t0), 0);
    assert.equal(guard.takeRegistrationSlot('10.4.4.4', t0 + 1), 0);
    assert.ok(guard.takeRegistrationSlot('10.4.4.4', t0 + 2) > 59 * 60);
    assert.equal(guard.takeRegistrationSlot('10.4.4.5', t0 + 2), 0);
    assert.equal(guard.takeRegistrationSlot('10.4.4.4', t0 + 60 * 60_000 + 1), 0);
  });

  test('0 turns a limit off', () => {
    process.env.LOGIN_FAILURES_PER_EMAIL = '0';
    process.env.LOGIN_FAILURES_PER_IP = '0';
    try {
      for (let i = 0; i < 50; i++) guard.recordLoginFailure('d@x.y', '10.5.5.5');
      assert.equal(guard.loginLockedFor('d@x.y', '10.5.5.5'), 0);
    } finally {
      process.env.LOGIN_FAILURES_PER_EMAIL = '3';
      process.env.LOGIN_FAILURES_PER_IP = '5';
    }
  });
});

describe('login and registration routes', () => {
  let server: Server;
  let base: string;

  before(() => {
    guard.resetLoginLimits();
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  const post = (p: string, body: unknown) =>
    fetch(`${base}/api/auth/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  test('after 3 wrong passwords even the right password is refused for a while, with Retry-After', async () => {
    assert.equal((await post('register', { name: 'Lock', email: 'lock@test.local', password: 'right-pass-1' })).status, 201);
    for (let i = 0; i < 3; i++) assert.equal((await post('login', { email: 'lock@test.local', password: 'wrong' })).status, 401);

    const locked = await post('login', { email: 'lock@test.local', password: 'right-pass-1' });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    assert.match((await locked.json()).error, /Too many failed sign-in attempts\. Try again in \d+ minutes?\./);
  });

  test('an unknown e-mail is locked the same way, so the lock does not reveal which accounts exist', async () => {
    guard.resetLoginLimits();
    for (let i = 0; i < 3; i++) assert.equal((await post('login', { email: 'ghost@test.local', password: 'x' })).status, 401);
    assert.equal((await post('login', { email: 'ghost@test.local', password: 'x' })).status, 429);
  });

  test('a successful login resets the e-mail count', async () => {
    guard.resetLoginLimits();
    for (let i = 0; i < 2; i++) await post('login', { email: 'lock@test.local', password: 'wrong' });
    assert.equal((await post('login', { email: 'lock@test.local', password: 'right-pass-1' })).status, 200);
    for (let i = 0; i < 2; i++) assert.equal((await post('login', { email: 'lock@test.local', password: 'wrong' })).status, 401);
    assert.equal((await post('login', { email: 'lock@test.local', password: 'right-pass-1' })).status, 200);
  });

  test('a non-text e-mail or password is rejected cleanly', async () => {
    assert.equal((await post('login', { email: { $ne: '' }, password: 'x' })).status, 400);
    assert.equal((await post('login', { email: 'a@b.c', password: ['x'] })).status, 400);
  });

  test('registrations from one network are limited per hour', async () => {
    guard.resetLoginLimits();
    assert.equal((await post('register', { name: 'One', email: 'one@test.local', password: 'pass-123456' })).status, 201);
    assert.equal((await post('register', { name: 'Two', email: 'two@test.local', password: 'pass-123456' })).status, 201);
    const third = await post('register', { name: 'Three', email: 'three@test.local', password: 'pass-123456' });
    assert.equal(third.status, 429);
    assert.match((await third.json()).error, /Too many new accounts from this network/);
  });
});
