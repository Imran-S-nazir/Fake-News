import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-mediaguard-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of ['MEDIA_RATE_LIMIT_PER_USER', 'MEDIA_RATE_LIMIT_GLOBAL', 'MEDIA_RATE_WINDOW_MS']) delete process.env[k];

const auth = await import('../authService');
await auth.initAuthSecret();
const { apiRouter } = await import('../routes/api');
const { takeMediaSlot, resetMediaRateLimits } = await import('../mediaGuard');

let server: Server;
let base: string;
const token = (userId: string) => auth.generateToken({ userId, email: `${userId}@test.local`, role: 'r' });

// Requests below are deliberately invalid (e.g. no mediaUrl), so a request the guard lets through ends in a 400
// from the route itself without running any real analysis. 401/429 mean the guard stopped it.
async function post(route: string, body: unknown, userId?: string) {
  const res = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(userId ? { Authorization: `Bearer ${token(userId)}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json(), retryAfter: res.headers.get('retry-after') };
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  resetMediaRateLimits();
  for (const k of ['MEDIA_RATE_LIMIT_PER_USER', 'MEDIA_RATE_LIMIT_GLOBAL', 'MEDIA_RATE_WINDOW_MS']) delete process.env[k];
});

describe('media routes require sign-in', () => {
  test('anonymous media requests get 401 on every route that analyses media', async () => {
    assert.equal((await post('/api/media/forensics', {})).status, 401);
    assert.equal((await post('/api/verify', { inputType: 'image', content: '' })).status, 401);
    assert.equal((await post('/api/verify', { inputType: 'audio', content: '' })).status, 401);
    assert.equal((await post('/api/analyze/image', {})).status, 401);
    assert.equal((await post('/api/analyze/video', {})).status, 401);
    assert.equal((await post('/api/bot/message', { mediaUrl: 'data:image/png;base64,AA' })).status, 401);
  });

  test('an invalid token is rejected', async () => {
    const res = await fetch(`${base}/api/media/forensics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-a-token' },
      body: '{}',
    });
    assert.equal(res.status, 401);
  });

  test('signed-in users get through', async () => {
    assert.equal((await post('/api/media/forensics', {}, 'alice')).status, 400);
  });

  test('text checks stay open to anonymous users and are not counted', async () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '1';
    assert.equal((await post('/api/verify', { inputType: 'text', content: '' })).status, 400);
    assert.equal((await post('/api/analyze/text', {})).status, 400);
    assert.equal((await post('/api/bot/message', {})).status, 400);
    assert.equal((await post('/api/verify', { inputType: 'text', content: '' }, 'alice')).status, 400);
    assert.equal((await post('/api/media/forensics', {}, 'alice')).status, 400); // still has its one media slot
  });
});

describe('media rate limits', () => {
  test('per-user limit returns 429 with Retry-After, shared across media routes', async () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '2';
    assert.equal((await post('/api/media/forensics', {}, 'alice')).status, 400);
    assert.equal((await post('/api/analyze/image', {}, 'alice')).status, 400);
    const limited = await post('/api/verify', { inputType: 'image', content: '' }, 'alice');
    assert.equal(limited.status, 429);
    assert.match(limited.body.error, /limit of 2 image, video and voice-note checks per hour/);
    assert.ok(Number(limited.retryAfter) > 0);
    // Other users are unaffected
    assert.equal((await post('/api/media/forensics', {}, 'bob')).status, 400);
  });

  test('server-wide cap applies across users', async () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '10';
    process.env.MEDIA_RATE_LIMIT_GLOBAL = '3';
    for (const u of ['a', 'b', 'c']) assert.equal((await post('/api/media/forensics', {}, u)).status, 400);
    const limited = await post('/api/media/forensics', {}, 'd');
    assert.equal(limited.status, 429);
    assert.match(limited.body.error, /too many image, video and voice-note checks/);
  });

  test('slots free up when the rolling window passes', () => {
    process.env.MEDIA_RATE_LIMIT_PER_USER = '1';
    process.env.MEDIA_RATE_WINDOW_MS = '1000';
    assert.equal(takeMediaSlot('u', 10_000), null);
    assert.deepEqual(takeMediaSlot('u', 10_400), { retryAfterSec: 1, scope: 'user' });
    assert.equal(takeMediaSlot('u', 11_001), null);
  });
});
