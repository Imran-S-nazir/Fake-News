import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TRUTHCHECK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-checkguard-')), 'test.db');
const { takeCheckSlot, guardChecks, resetCheckLimits, checkLimits } = await import('../checkGuard');
const { databaseHealth } = await import('../db');

function fakeRes() {
  const r: any = { statusCode: 200, headers: {} as Record<string, string>, body: null };
  r.status = (c: number) => ((r.statusCode = c), r);
  r.json = (b: any) => ((r.body = b), r);
  r.setHeader = (k: string, v: string) => (r.headers[k] = v);
  return r;
}
function run(req: any) {
  const res = fakeRes();
  let passed = false;
  guardChecks(req, res, () => (passed = true));
  return { passed, res };
}

describe('check limits for a public deployment', () => {
  beforeEach(() => resetCheckLimits());
  afterEach(() => {
    delete process.env.ANON_CHECKS_PER_HOUR;
    delete process.env.USER_CHECKS_PER_HOUR;
  });

  test('defaults: 20 per hour per visitor IP, 100 per signed-in user', () => {
    assert.deepEqual(checkLimits(), { anonymous: 20, user: 100 });
  });

  test('a visitor is stopped after the hourly limit with 429 and Retry-After; another IP is not affected', () => {
    process.env.ANON_CHECKS_PER_HOUR = '3';
    for (let i = 0; i < 3; i++) assert.equal(run({ ip: '1.2.3.4' }).passed, true);
    const blocked = run({ ip: '1.2.3.4' });
    assert.equal(blocked.passed, false);
    assert.equal(blocked.res.statusCode, 429);
    assert.ok(Number(blocked.res.headers['Retry-After']) > 0);
    assert.match(blocked.res.body.error, /3 checks per hour for visitors/);
    assert.equal(run({ ip: '5.6.7.8' }).passed, true);
  });

  test('signed-in users are counted per account with their own, higher limit', () => {
    process.env.ANON_CHECKS_PER_HOUR = '1';
    process.env.USER_CHECKS_PER_HOUR = '2';
    assert.equal(run({ ip: '9.9.9.9', user: { userId: 'u1' } }).passed, true);
    assert.equal(run({ ip: '9.9.9.9', user: { userId: 'u1' } }).passed, true);
    assert.equal(run({ ip: '9.9.9.9', user: { userId: 'u1' } }).res.statusCode, 429);
    assert.equal(run({ ip: '9.9.9.9' }).passed, true, 'the visitor allowance of the same IP is separate');
  });

  test('slots free up after an hour; 0 turns a limit off', () => {
    const t = Date.now();
    assert.equal(takeCheckSlot('k', 1, t), 0);
    assert.ok(takeCheckSlot('k', 1, t + 1000) > 0);
    assert.equal(takeCheckSlot('k', 1, t + 3600_001), 0);
    for (let i = 0; i < 50; i++) assert.equal(takeCheckSlot('free', 0, t), 0);
  });

  test('database health reports a readable, writable database and whether a persistent path is set', async () => {
    const h = await databaseHealth();
    assert.equal(h.storage, 'file');
    assert.equal(h.ok, true);
    assert.equal(h.writable, true);
    assert.equal(h.persistentPath, true);
    assert.equal(typeof h.users, 'number');
    assert.ok(!JSON.stringify(h).includes('test.db'), 'the file path is not exposed');
  });
});
