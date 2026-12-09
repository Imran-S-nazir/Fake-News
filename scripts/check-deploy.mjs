#!/usr/bin/env node
// Checks a deployed TruthCheck: server, database (read, write, persistent disk), accounts, a real fact-check,
// history, and the Python media worker.
//
//   node scripts/check-deploy.mjs https://your-app.onrender.com
//
// Run it again after a redeploy: if it signs in to the existing test account, the database survived the restart.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/check-deploy.mjs https://your-app.onrender.com');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const EMAIL = 'deploy-check@example.com';
const PASSWORD = process.env.DEPLOY_CHECK_PASSWORD || 'Deploy-Check#2026';

let failures = 0;
const ok = (name, detail = '') => console.log(`  PASS  ${name}${detail ? ' - ' + detail : ''}`);
const bad = (name, detail = '') => (failures++, console.log(`  FAIL  ${name}${detail ? ' - ' + detail : ''}`));
const warn = (name, detail = '') => console.log(`  WARN  ${name}${detail ? ' - ' + detail : ''}`);

async function call(method, url, body, token, timeoutMs = 120000) {
  const started = Date.now();
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, ms: Date.now() - started };
}

console.log(`Checking ${base}\n`);

// 1. Server and database
console.log('Server and database');
let health;
try {
  health = await call('GET', '/api/health', null, null, 90000); // the first request may wake a cold server
} catch (err) {
  bad('Server reachable', String(err.message || err));
  process.exit(1);
}
if (health.status === 200 && health.json?.status === 'ok') ok('Server is up', `${health.ms} ms`);
else bad('Server is up', `HTTP ${health.status}`);
health.json?.geminiConfigured ? ok('Gemini API key configured') : bad('Gemini API key configured', 'set GEMINI_API_KEY');
const db = health.json?.database;
if (db?.ok && db?.writable) ok('Database readable and writable', `${db.users} user account(s)`);
else bad('Database readable and writable', db?.error || 'no database status (is this the new version?)');
if (db?.storage === 'turso') ok('Database is Turso (hosted), so data is kept across restarts');
else if (db?.persistentPath) ok('Database file on a persistent disk (TRUTHCHECK_DB_PATH set)');
else bad('Database survives restarts', 'set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (free hosting) or TRUTHCHECK_DB_PATH on a persistent disk');

const page = await call('GET', '/');
page.status === 200 && /<div id="root">/.test(page.text) ? ok('Web app page served') : bad('Web app page served', `HTTP ${page.status}`);

// 2. Accounts (an existing test account means the database kept its data across restarts)
console.log('\nAccounts');
let token;
let login = await call('POST', '/api/auth/login', { email: EMAIL, password: PASSWORD });
if (login.status === 200 && login.json?.token) {
  token = login.json.token;
  ok('Signed in to the existing test account', 'data survived since the last check');
} else {
  const reg = await call('POST', '/api/auth/register', { name: 'Deploy Check', email: EMAIL, password: PASSWORD });
  if (reg.status === 201 && reg.json?.token) {
    token = reg.json.token;
    ok('Created the test account', 'run this script again after a redeploy to confirm the data is kept');
  } else bad('Create test account', `HTTP ${reg.status} ${reg.json?.error || ''}`);
}
if (token) {
  const me = await call('GET', '/api/auth/me', null, token);
  me.status === 200 ? ok('Session token accepted') : bad('Session token accepted', `HTTP ${me.status}`);
}

// 3. A real fact-check, saved to history
console.log('\nFact-check');
let checkId;
if (token) {
  const claim = 'UNESCO has declared Jana Gana Mana the best national anthem in the world.';
  const v = await call('POST', '/api/verify', { content: claim, inputType: 'text', language: 'en' }, token, 150000);
  const r = v.json;
  const answered = v.status === 200 && r?.verdict && r.analysisPerformed !== false;
  if (v.status !== 200 || !r?.verdict) bad('Claim check', `HTTP ${v.status} ${r?.error || ''}`);
  else if (r.analysisPerformed === false) warn('Claim check', `the AI did not answer (${r.summary?.slice(0, 80)}); Gemini may be busy or out of quota, run the check again in a few minutes`);
  else {
    const evidence = (r.contradicting_evidence || []).length + (r.supporting_evidence || []).length;
    ['LIKELY FALSE', 'MISLEADING'].includes(r.verdict)
      ? ok('Known hoax rated false', `${r.verdict} (${r.confidence}), ${evidence} linked source(s), ${(v.ms / 1000).toFixed(1)} s${r.cachedFrom ? ', reused result' : ''}`)
      : bad('Known hoax rated false', `got ${r.verdict}`);
    if (!evidence) warn('Evidence', 'no linked sources: check TAVILY_API_KEY / GOOGLE_FACTCHECK_KEY');
  }
  if (!answered) warn('History', 'skipped: unanswered checks are not saved');
  const h = answered ? await call('GET', '/api/history', null, token) : null;
  const item = (h?.json?.history || []).find((x) => /Jana Gana Mana/i.test(x.input_content || x.inputContent || x.claim || ''));
  if (h && item) {
    checkId = item.id;
    ok('Check saved to history (database write + read)');
  } else if (h) bad('Check saved to history', `HTTP ${h.status}`);
}

// 4. Python media worker (ELA and noise analysis run in Python inside the server)
console.log('\nMedia analysis');
if (token) {
  const img = fs.readFileSync(path.join(here, '..', 'server', '__tests__', 'fixtures', 'c2pa', 'camera.jpg'));
  const m = await call('POST', '/api/media/forensics', { mediaUrl: `data:image/jpeg;base64,${img.toString('base64')}`, mediaType: 'image', fresh: true }, token, 150000);
  const rep = m.json?.report || m.json;
  if (m.status !== 200 || !rep?.assessment) bad('Media forensics', `HTTP ${m.status} ${m.json?.error || ''}`);
  else {
    ok('Media forensics answered', `${rep.assessment}, ${(m.ms / 1000).toFixed(1)} s`);
    rep.elaScore !== undefined || rep.noiseAnalysis ? ok('Python worker (ELA / noise analysis) ran') : bad('Python worker ran', 'no ELA or noise result: is Python installed in the image?');
    const c2pa = (rep.imagePipeline?.signals || []).find((s) => s.id === 'c2pa');
    c2pa?.status === 'ran' ? ok('Content Credentials (c2pa-python) check ran') : warn('Content Credentials check', c2pa?.summary || 'did not run');
  }
}

// Clean up the test check (the test account stays so the next run can confirm persistence)
if (token && checkId) await call('DELETE', `/api/history/${checkId}`, null, token);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
