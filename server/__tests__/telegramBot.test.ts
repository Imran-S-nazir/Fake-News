import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-telegram-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of [
  'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY',
  'GOOGLE_VISION_API_KEY', 'TRUFOR_DIR', 'TELEGRAM_ALLOWED_USERS', 'TELEGRAM_RATE_LIMIT_PER_USER', 'MEDIA_RATE_LIMIT_PER_USER', 'GEMINI_MODEL',
]) delete process.env[k];
const TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijk';
process.env.TELEGRAM_BOT_TOKEN = TOKEN;
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const bot = await import('../telegramBot');
const { setGeminiClientForTesting, resetGeminiModelPauses } = await import('../geminiService');
const { clearResultCache } = await import('../resultCache');
const { resetMediaRateLimits } = await import('../mediaGuard');
const { getVerifications } = await import('../db');

const realFetch = globalThis.fetch;
const JPEG = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'c2pa', 'plain.jpg'));

let tgCalls: Array<{ method: string; body: any }> = [];
let webhookInfoUrl = '';
let failGetMe = 0; // network failures to simulate before getMe works
let fileSize = JPEG.length;
let fileBytes: Buffer = JPEG;
let prompts: string[] = [];
let mimes: string[] = [];
let geminiCalls = 0;
let reply: any;

const sent = () => tgCalls.filter((c) => c.method === 'sendMessage');
const edits = () => tgCalls.filter((c) => c.method === 'editMessageText');
/** The final text shown to the user for the last check (the edited "Checking…" message). */
const lastAnswer = () => edits().at(-1)?.body.text as string;

before(() => {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (url.startsWith(`https://api.telegram.org/file/bot${TOKEN}/`)) return new Response(fileBytes, { status: 200 });
    const m = url.match(/^https:\/\/api\.telegram\.org\/bot[^/]+\/(\w+)$/);
    if (m && m[1] === 'getMe' && failGetMe > 0) {
      failGetMe--;
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ETIMEDOUT' } });
    }
    if (m) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      tgCalls.push({ method: m[1], body });
      const result =
        m[1] === 'sendMessage' ? { message_id: 1000 + tgCalls.length }
        : m[1] === 'getFile' ? { file_id: body.file_id, file_path: 'photos/file_1.jpg', file_size: fileSize }
        : m[1] === 'getMe' ? { username: 'TruthCheckTestBot' }
        : m[1] === 'getWebhookInfo' ? { url: webhookInfoUrl }
        : true;
      return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  setGeminiClientForTesting(null);
});
beforeEach(async () => {
  tgCalls = [];
  prompts = [];
  mimes = [];
  fileBytes = JPEG;
  geminiCalls = 0;
  fileSize = JPEG.length;
  reply = {
    verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'Penguins signed a <lunar> treaty', summary: 'No such treaty exists & never did.',
    forensics: { assessment: 'Likely Authentic', confidence: 'MEDIUM', aiGeneratedProbability: 3, indicators: [], contextNote: 'n' },
    reading: { hasText: true, kind: 'chat_screenshot', text: 'Penguins signed a treaty', mainClaim: 'Penguins signed a treaty', checkable: true, attributedSource: 'Family Group' },
    assessment: 'Likely Authentic', aiGeneratedProbability: 3, indicators: [], contextNote: 'n',
  };
  setGeminiClientForTesting({
    models: {
      generateContent: async (req: any) => {
        geminiCalls++;
        prompts.push(req.contents[0].parts.find((p: any) => p.text)?.text || '');
        for (const p of req.contents[0].parts) if (p.inlineData) mimes.push(p.inlineData.mimeType);
        return { text: JSON.stringify(reply), candidates: [] };
      },
    },
  } as any);
  bot.resetTelegramState();
  bot.setBotUsernameForTesting('TruthCheckTestBot');
  await clearResultCache();
  resetMediaRateLimits();
  resetGeminiModelPauses();
  delete process.env.TELEGRAM_ALLOWED_USERS;
  delete process.env.TELEGRAM_RATE_LIMIT_PER_USER;
});

let nextId = 1;
const msg = (over: any = {}) => ({
  update_id: nextId,
  message: { message_id: nextId++, chat: { id: 42, type: 'private' }, from: { id: 7, username: 'alice' }, ...over },
});
const group = (over: any = {}) => msg({ chat: { id: -100, type: 'supergroup' }, ...over });

describe('commands', () => {
  test('/start and /help explain the bot, including what happens to the data', async () => {
    await bot.handleUpdate(msg({ text: '/start' }));
    assert.equal(sent().length, 1);
    assert.match(sent()[0].body.text, /Send or forward me a claim/);
    assert.match(sent()[0].body.text, /processed by AI/);
    assert.equal(sent()[0].body.parse_mode, 'HTML');
  });

  test('/lang sets the reply language used for the checks', async () => {
    await bot.handleUpdate(msg({ text: '/lang hi' }));
    assert.match(sent()[0].body.text, /reply in <b>hi<\/b>/);
    await bot.handleUpdate(msg({ text: 'Penguins signed a lunar treaty' }));
    assert.match(prompts.at(-1)!, /INPUT LANGUAGE: Hindi/);
    await bot.handleUpdate(msg({ text: '/lang klingon' }));
    assert.match(sent().at(-1)!.body.text, /Unknown language/);
  });

  test('Hindi script is answered in Hindi without /lang', async () => {
    await bot.handleUpdate(msg({ text: 'भारत की राजधानी नई दिल्ली है' }));
    assert.match(prompts.at(-1)!, /INPUT LANGUAGE: Hindi/);
  });

  test('commands for another bot are ignored', async () => {
    await bot.handleUpdate(group({ text: '/check@SomeOtherBot hello' }));
    assert.equal(tgCalls.length, 0);
  });
});

describe('private chat checks', () => {
  test('a text claim: "Checking…" is sent, then edited into the verdict with escaped HTML', async () => {
    await bot.handleUpdate(msg({ text: 'Penguins signed a lunar treaty' }));
    assert.match(sent()[0].body.text, /Checking/);
    assert.equal(sent()[0].body.reply_parameters.message_id, nextId - 1);
    const answer = lastAnswer();
    // No sources were retrieved in this test, so the app caps confidence at LOW
    assert.match(answer, /^❌ <b>LIKELY FALSE<\/b> \(low confidence\)/);
    assert.match(answer, /Penguins signed a &lt;lunar&gt; treaty/);
    assert.match(answer, /never did\./);
    assert.match(answer, /evidence, not certainty/);
    assert.equal(geminiCalls, 1);
  });

  test('a photo is downloaded and checked as an image; the bot token never reaches the result or history', async () => {
    await bot.handleUpdate(msg({ photo: [{ file_id: 'small', file_size: 100 }, { file_id: 'large', file_size: JPEG.length }], caption: 'Is this real?' }));
    assert.deepEqual(tgCalls.find((c) => c.method === 'getFile')!.body, { file_id: 'large' });
    const answer = lastAnswer();
    // No dedicated classifier in this test, so the picture checks are inconclusive
    assert.match(answer, /<b>Image checks:<\/b> Inconclusive/);
    assert.match(answer, /Image presented as coming from: Family Group/);
    const stored = JSON.stringify(await getVerifications(50));
    assert.ok(!stored.includes(TOKEN) && !stored.includes('AAFakeToken'), 'token must not be stored');
  });

  test('files over 20 MB are refused with a clear message', async () => {
    await bot.handleUpdate(msg({ video: { file_id: 'v', file_size: 30 * 1024 * 1024, mime_type: 'video/mp4' } }));
    assert.match(lastAnswer(), /larger than 20 MB/);
    assert.equal(tgCalls.filter((c) => c.method === 'getFile').length, 0);
  });

  test('a voice message is transcribed, then its claim is fact-checked; the transcript is shown', async () => {
    fileBytes = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(300)]);
    fileSize = fileBytes.length;
    reply = {
      ...reply,
      hasSpeech: true,
      transcript: 'Listen, penguins signed a treaty with the moon. Forward to all groups!',
      language: 'English',
      mainClaim: 'Penguins signed a treaty with the moon',
      searchQuery: 'penguins treaty moon',
      checkable: true,
      attributedSource: 'a famous scientist',
    };
    await bot.handleUpdate(msg({ voice: { file_id: 'v1', file_size: fileSize, mime_type: 'audio/ogg' } }));
    assert.match(sent()[0].body.text, /Listening and checking/);
    assert.deepEqual(tgCalls.find((c) => c.method === 'getFile')!.body, { file_id: 'v1' });
    // One call listens to the audio, one judges the claim (the audio is not sent again)
    assert.equal(geminiCalls, 2);
    assert.deepEqual(mimes, ['audio/ogg']);
    assert.match(prompts[1], /TRANSCRIPT OF THE VOICE NOTE/);
    assert.match(prompts[1], /Main claim made in the voice note: "Penguins signed a treaty with the moon"/);
    const answer = lastAnswer();
    assert.match(answer, /Heard in the voice note/);
    assert.match(answer, /penguins signed a treaty with the moon/);
    assert.match(answer, /The speaker cites: a famous scientist/);
    // "Forward to all groups" in the transcript is flagged
    assert.match(answer, /Warning signs in this message/);
  });

  test('an unreadable audio file is explained, not sent to the AI', async () => {
    await bot.handleUpdate(msg({ audio: { file_id: 'a1', file_size: JPEG.length, mime_type: 'audio/mpeg' } }));
    assert.match(lastAnswer(), /could not be read as audio/);
    assert.equal(geminiCalls, 0);
  });

  test('the same claim again is served from the cache (and says so); /recheck runs a fresh check', async () => {
    await bot.handleUpdate(msg({ text: 'Claim for the cache' }));
    await bot.handleUpdate(msg({ text: 'claim for   the CACHE' }));
    assert.equal(geminiCalls, 1);
    assert.match(lastAnswer(), /reused that result\. Send \/recheck/);
    await bot.handleUpdate(msg({ text: '/recheck' }));
    assert.equal(geminiCalls, 2);
    assert.doesNotMatch(lastAnswer(), /reused that result/);
  });
});

describe('groups', () => {
  test('ordinary group messages are ignored', async () => {
    await bot.handleUpdate(group({ text: 'Penguins signed a lunar treaty' }));
    assert.equal(tgCalls.length, 0);
  });

  test('/check as a reply checks the replied-to message and answers under it', async () => {
    await bot.handleUpdate(group({ text: '/check', reply_to_message: { message_id: 555, text: 'WhatsApp will charge Rs 99 a month' } }));
    assert.equal(sent()[0].body.reply_parameters.message_id, 555);
    assert.match(prompts.at(-1)!, /WhatsApp will charge Rs 99 a month/);
    assert.match(lastAnswer(), /LIKELY FALSE/);
  });

  test('/check with text, and /check alone explains how to use it', async () => {
    await bot.handleUpdate(group({ text: '/check@TruthCheckTestBot Moon landing was faked' }));
    assert.match(prompts.at(-1)!, /Moon landing was faked/);
    tgCalls = [];
    await bot.handleUpdate(group({ text: '/check' }));
    assert.match(sent()[0].body.text, /Reply to a message with \/check/);
  });
});

describe('limits and access', () => {
  test('per-user hourly limit', async () => {
    process.env.TELEGRAM_RATE_LIMIT_PER_USER = '1';
    await bot.handleUpdate(msg({ text: 'First distinct claim' }));
    await bot.handleUpdate(msg({ text: 'Second distinct claim' }));
    assert.match(sent().at(-1)!.body.text, /limit of 1 checks per hour/);
    assert.equal(geminiCalls, 1);
  });

  test('a cached answer does not use up the limit', async () => {
    process.env.TELEGRAM_RATE_LIMIT_PER_USER = '2';
    await bot.handleUpdate(msg({ text: 'Repeated claim' }));
    await bot.handleUpdate(msg({ text: 'Repeated claim' }));
    await bot.handleUpdate(msg({ text: 'Another claim' }));
    assert.match(lastAnswer(), /LIKELY FALSE/, 'third check still allowed: the cached one was refunded');
  });

  test('TELEGRAM_ALLOWED_USERS restricts who can use it (by id or @username)', async () => {
    process.env.TELEGRAM_ALLOWED_USERS = '@alice, 99';
    await bot.handleUpdate(msg({ from: { id: 8, username: 'mallory' }, text: 'some claim' }));
    assert.match(sent()[0].body.text, /private/);
    assert.equal(geminiCalls, 0);
    await bot.handleUpdate(msg({ from: { id: 99 }, text: 'claim by id' }));
    await bot.handleUpdate(msg({ text: 'claim by username' }));
    assert.equal(geminiCalls, 2);
  });
});

describe('parsing and formatting', () => {
  test('what can be checked in a message', () => {
    assert.deepEqual(bot.requestFromMessage({ text: '  hello  ' }), { kind: 'text', text: 'hello' });
    assert.equal((bot.requestFromMessage({ document: { file_id: 'd', mime_type: 'image/png' } }) as any).mediaType, 'image');
    assert.match((bot.requestFromMessage({ document: { file_id: 'd', mime_type: 'application/pdf' } }) as any).unsupported, /Only text/);
    assert.equal(bot.requestFromMessage({ sticker: {} }), null);
    assert.equal((bot.requestFromMessage({ animation: { file_id: 'a' } }) as any).mediaType, 'video');
  });

  test('sources are listed as links (only http/https), at most 3', () => {
    const text = bot.formatResult({
      verdict: 'LIKELY TRUE', confidence: 'MEDIUM', claim: 'c', summary: 's', inputType: 'text',
      supporting_evidence: [
        { publisher: 'Reuters', url: 'https://reuters.com/a', title: 't' },
        { publisher: 'Bad', url: 'javascript:alert(1)', title: 't' },
        { publisher: 'AP', url: 'https://apnews.com/b?x=1&y=2', title: 't' },
      ],
      contradicting_evidence: [],
      sources: [],
    } as any);
    assert.match(text, /<a href="https:\/\/reuters\.com\/a">Reuters<\/a>/);
    assert.match(text, /href="https:\/\/apnews\.com\/b\?x=1&amp;y=2"/);
    assert.doesNotMatch(text, /javascript:/);
  });

  test('warning signs and rumour memory are shown (escaped)', () => {
    const base = { verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'c', summary: 's', inputType: 'text', supporting_evidence: [], contradicting_evidence: [], sources: [] };
    const flagged = bot.formatResult({
      ...base,
      redFlags: [
        { kind: 'urgency', label: 'False urgency', explanation: 'e', excerpts: ['now'] },
        { kind: 'chain_forward', label: 'Pressure <to> forward', explanation: 'e', excerpts: ['x'] },
      ],
      rumourMatch: { similarity: 0.93, reused: true, checkedAt: new Date(Date.now() - 2 * 3600_000).toISOString(), claim: 'c', verdict: 'LIKELY FALSE', confidence: 'HIGH', timesSeen: 3 },
    } as any);
    assert.match(flagged, /Warning signs in this message:<\/b> False urgency · Pressure &lt;to&gt; forward/);
    assert.match(flagged, /Rumour memory: this message is 93% similar to a rumour checked 2 h ago/);
    const note = bot.formatResult({
      ...base,
      rumourMatch: { similarity: 0.6, reused: false, checkedAt: new Date().toISOString(), claim: 'RBI ₹350 note', verdict: 'LIKELY FALSE', confidence: 'HIGH', source: { name: 'Factly', url: 'https://factly.in/a' }, timesSeen: 1 },
    } as any);
    assert.match(note, /Seen before: a similar rumour \("RBI ₹350 note"\) was rated LIKELY FALSE .*\(Factly\)/);
    assert.doesNotMatch(bot.formatResult(base as any), /Warning signs|Rumour memory|Seen before/);
  });

  test('token format check', () => {
    assert.equal(bot.telegramConfigured(), true);
    process.env.TELEGRAM_BOT_TOKEN = 'not-a-token';
    assert.equal(bot.telegramConfigured(), false);
    process.env.TELEGRAM_BOT_TOKEN = TOKEN;
  });
});

describe('stuck checks', () => {
  test('a check that runs past TELEGRAM_CHECK_TIMEOUT_MS replaces "Checking…" with a timeout message', async () => {
    process.env.TELEGRAM_CHECK_TIMEOUT_MS = '200';
    // Gemini never answers; its own limits are set short so the background call ends soon after the test
    process.env.GEMINI_TIMEOUT_MS = '600';
    process.env.GEMINI_TOTAL_TIMEOUT_MS = '900';
    setGeminiClientForTesting({ models: { generateContent: () => new Promise(() => {}) } } as any);
    try {
      const started = Date.now();
      await bot.handleUpdate(msg({ text: 'A claim the AI never answers about' }));
      assert.ok(Date.now() - started < 600, 'the bot answers at the deadline, not when Gemini gives up');
      assert.match(sent()[0].body.text, /Checking/);
      assert.match(lastAnswer(), /took too long.*\/recheck/s);
      assert.equal((await getVerifications(50, null)).filter((v: any) => /never answers/.test(v.input_content)).length, 0, 'nothing saved');
    } finally {
      delete process.env.TELEGRAM_CHECK_TIMEOUT_MS;
      delete process.env.GEMINI_TIMEOUT_MS;
      delete process.env.GEMINI_TOTAL_TIMEOUT_MS;
      await new Promise((r) => setTimeout(r, 1000)); // let the abandoned Gemini call finish before the next test
    }
  });
});

describe('nothing to check', () => {
  test('just the bot @name shows the help instead of running a check', async () => {
    await bot.handleUpdate(msg({ text: '@TruthCheckTestBot' }));
    assert.equal(geminiCalls, 0);
    assert.match(sent()[0].body.text, /Send or forward me a claim/);
  });

  test('a single word asks for the full claim; two words are checked', async () => {
    await bot.handleUpdate(msg({ text: 'hello' }));
    assert.equal(geminiCalls, 0);
    assert.match(sent()[0].body.text, /Send me the full claim/);
    await bot.handleUpdate(msg({ text: 'Modi died' }));
    assert.equal(geminiCalls, 1);
  });

  test('the bot mention is removed from a real claim before checking; a lone link is still checked', async () => {
    await bot.handleUpdate(msg({ text: '@TruthCheckTestBot Penguins signed a lunar treaty' }));
    assert.match(prompts.at(-1)!, /"""Penguins signed a lunar treaty"""/);
    assert.doesNotMatch(prompts.at(-1)!, /@TruthCheckTestBot/);
    tgCalls = [];
    await bot.handleUpdate(msg({ text: 'https://example.invalid/story' }));
    assert.doesNotMatch(sent()[0]?.body.text || '', /full claim/);
  });
});

describe('webhook mode (free hosting that sleeps when idle)', () => {
  const res = () => {
    const r: any = { code: 0, body: undefined };
    r.status = (c: number) => ((r.code = c), { json: (b: unknown) => (r.body = b), end: () => undefined });
    return r;
  };
  const update = (id: number, text: string) => ({ update_id: id, message: { message_id: id, chat: { id: 42, type: 'private' }, from: { id: 7 }, text } });
  const settle = () => new Promise((r) => setTimeout(r, 150));
  afterEach(() => {
    delete process.env.TELEGRAM_MODE;
    delete process.env.TELEGRAM_WEBHOOK_BASE_URL;
    webhookInfoUrl = '';
    bot.stopTelegramBot();
  });

  test('updates are refused without the secret header, or when webhook mode is off', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    const r1 = res();
    bot.telegramWebhookHandler({ headers: {}, body: update(9001, '/start') }, r1);
    assert.equal(r1.code, 401);
    const r2 = res();
    bot.telegramWebhookHandler({ headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body: update(9002, '/start') }, r2);
    assert.equal(r2.code, 401);
    delete process.env.TELEGRAM_MODE;
    const r3 = res();
    bot.telegramWebhookHandler({ headers: { 'x-telegram-bot-api-secret-token': bot.webhookSecret() }, body: update(9003, '/start') }, r3);
    assert.equal(r3.code, 401, 'polling mode accepts no webhook posts');
    await settle();
    assert.equal(sent().length, 0);
  });

  test('a genuine update is acknowledged at once and answered; a resent update is handled only once', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    const headers = { 'x-telegram-bot-api-secret-token': bot.webhookSecret() };
    const r = res();
    bot.telegramWebhookHandler({ headers, body: update(9100, '/start') }, r);
    assert.equal(r.code, 200);
    bot.telegramWebhookHandler({ headers, body: update(9100, '/start') }, res()); // Telegram retry
    await settle();
    assert.equal(sent().length, 1, 'answered once');
    assert.match(sent()[0].body.text, /Send or forward me a claim/);
  });

  test('startup registers the webhook with the public https address and the secret; no polling', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.TELEGRAM_WEBHOOK_BASE_URL = 'https://truthcheck.example.com/';
    assert.equal(await bot.startTelegramBot(), true);
    const hook = tgCalls.find((c) => c.method === 'setWebhook')!;
    assert.equal(hook.body.url, 'https://truthcheck.example.com/api/telegram/webhook');
    assert.equal(hook.body.secret_token, bot.webhookSecret());
    assert.ok(!hook.body.secret_token.includes(TOKEN.split(':')[1]), 'the secret does not reveal the bot token');
    assert.ok(!tgCalls.some((c) => c.method === 'getUpdates' || c.method === 'deleteWebhook'));
  });

  test('webhook mode without a public https address stays off', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.TELEGRAM_WEBHOOK_BASE_URL = 'http://localhost:3001';
    assert.equal(await bot.startTelegramBot(), false);
    assert.ok(!tgCalls.some((c) => c.method === 'setWebhook'));
  });

  test('local polling does not remove a webhook used by the deployed app', async () => {
    webhookInfoUrl = 'https://truthcheck.onrender.com/api/telegram/webhook';
    assert.equal(await bot.startTelegramBot(), false);
    assert.ok(!tgCalls.some((c) => c.method === 'deleteWebhook' || c.method === 'getUpdates'));
  });
});

describe('starting the bot when Telegram is briefly unreachable', () => {
  afterEach(() => {
    delete process.env.TELEGRAM_MODE;
    delete process.env.TELEGRAM_WEBHOOK_BASE_URL;
    failGetMe = 0;
    bot.stopTelegramBot();
  });

  test('live bug: "fetch failed" at boot is retried until the bot starts', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.TELEGRAM_WEBHOOK_BASE_URL = 'https://truthcheck.example.com';
    failGetMe = 2;
    await bot.startTelegramBotWithRetry([20, 20], 20);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(failGetMe, 0, 'both failures were retried');
    assert.ok(tgCalls.some((c) => c.method === 'setWebhook'), 'the bot started after the network came back');
  });

  test('configuration problems are not retried', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.TELEGRAM_WEBHOOK_BASE_URL = 'http://not-https.example.com';
    await bot.startTelegramBotWithRetry([20, 20], 20);
    const callsAfterFirst = tgCalls.filter((c) => c.method === 'getMe').length;
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(tgCalls.filter((c) => c.method === 'getMe').length, callsAfterFirst, 'no further attempts');
  });
});

describe('Telegram API relay and status', () => {
  afterEach(() => {
    delete process.env.TELEGRAM_API_BASE_URL;
    delete process.env.TELEGRAM_MODE;
    delete process.env.TELEGRAM_WEBHOOK_BASE_URL;
    bot.stopTelegramBot();
  });

  test('TELEGRAM_API_BASE_URL sends every Bot API call through the relay', async () => {
    process.env.TELEGRAM_API_BASE_URL = 'https://relay.example.workers.dev/';
    const seen: string[] = [];
    const stub = globalThis.fetch;
    globalThis.fetch = (async (input: any) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ ok: true, result: { username: 'TruthCheckTestBot' } }), { status: 200 });
    }) as typeof fetch;
    try {
      process.env.TELEGRAM_MODE = 'webhook';
      process.env.TELEGRAM_WEBHOOK_BASE_URL = 'https://truthcheck.example.com';
      await bot.startTelegramBot();
    } finally {
      globalThis.fetch = stub;
    }
    assert.ok(seen.length > 0 && seen.every((u) => u.startsWith(`https://relay.example.workers.dev/bot${TOKEN}/`)), seen.join(' '));
  });

  test('the status reports the mode and the last start-up error, never the token', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.TELEGRAM_WEBHOOK_BASE_URL = 'https://truthcheck.example.com';
    failGetMe = 1;
    await bot.startTelegramBot();
    const st = bot.telegramStatus();
    assert.equal(st.mode, 'webhook');
    assert.equal(st.running, false);
    assert.match(st.lastError || '', /fetch failed \(ETIMEDOUT\)/);
    assert.ok(!JSON.stringify(st).includes(TOKEN));
    failGetMe = 0;
  });
});
