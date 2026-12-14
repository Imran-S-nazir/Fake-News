import { createHash, timingSafeEqual } from 'node:crypto';
import { VerificationResult } from '../src/types';
import { runVerification, persistResult, InputType } from './verification';
import { takeMediaSlot, refundMediaSlot, mediaLimits } from './mediaGuard';
import { SUPPORTED_LANGUAGES } from '../src/data/knowledgeBase';

/**
 * Telegram bot: people send or forward a message, link, photo, screenshot, video or voice note and get a verdict back.
 *
 * Runs inside the server with long polling (no public URL needed) when TELEGRAM_BOT_TOKEN is set.
 *  - Private chats: every message is checked.
 *  - Groups: only "/check" (as a reply to a message, or followed by text), so the bot does not answer every message.
 *  - /lang sets the reply language for the chat; /recheck repeats the last check without the result cache.
 * Uses the same pipeline, result cache and media rate limits as the website.
 *
 * Settings: TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USERS (optional: comma-separated user ids or @usernames),
 * TELEGRAM_RATE_LIMIT_PER_USER (checks per user per hour, default 20).
 */

/**
 * Telegram Bot API address. Some hosting networks cannot reach api.telegram.org (connections time out); then point
 * TELEGRAM_API_BASE_URL at a relay that forwards to it (e.g. a Cloudflare Worker, see README).
 */
const apiBase = () => (process.env.TELEGRAM_API_BASE_URL?.trim() || 'https://api.telegram.org').replace(/\/+$/, '');
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024; // Bot API getFile limit
const MAX_CONCURRENT = 3;
/** A check that runs longer than this is reported as timed out, so "Checking…" never stays forever. */
const checkTimeoutMs = () => {
  const v = Number(process.env.TELEGRAM_CHECK_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 180_000;
};
class CheckTimeoutError extends Error {}
const HOUR = 3600_000;

const token = () => process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
export const telegramConfigured = () => /^\d+:[\w-]{20,}$/.test(token());

class TelegramError extends Error {
  constructor(public method: string, public code: number, description: string) {
    super(`Telegram ${method} failed (${code}): ${description}`);
  }
}

async function tg<T = any>(method: string, body: Record<string, unknown> = {}, timeoutMs = 15000): Promise<T> {
  const res = await fetch(`${apiBase()}/bot${token()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!json.ok) throw new TelegramError(method, json.error_code || res.status, json.description || 'unknown error');
  return json.result as T;
}

// ---------- per-chat state ----------

const chatLanguage = new Map<number, string>();
const lastRequest = new Map<number, CheckRequest>();
const userHits = new Map<string, number[]>();
let botUsername = '';

/** Test hook. */
export function resetTelegramState() {
  chatLanguage.clear();
  lastRequest.clear();
  userHits.clear();
  botUsername = '';
}

function perUserLimit(): number {
  const v = Number(process.env.TELEGRAM_RATE_LIMIT_PER_USER);
  return Number.isInteger(v) && v > 0 ? v : 20;
}

/** Rolling one-hour limit per Telegram user, for all checks (each one can call Gemini). Returns ms to wait, or 0. */
function takeUserSlot(userKey: string, now = Date.now()): number {
  const hits = (userHits.get(userKey) || []).filter((t) => t > now - HOUR);
  if (hits.length >= perUserLimit()) {
    userHits.set(userKey, hits);
    return hits[0] + HOUR - now;
  }
  hits.push(now);
  userHits.set(userKey, hits);
  return 0;
}

function refundUserSlot(userKey: string, at: number) {
  const hits = userHits.get(userKey);
  const i = hits ? hits.lastIndexOf(at) : -1;
  if (hits && i !== -1) hits.splice(i, 1);
}

function isAllowed(user: any): boolean {
  const list = (process.env.TELEGRAM_ALLOWED_USERS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
  if (!list.length) return true;
  return list.includes(String(user?.id)) || (!!user?.username && list.includes(String(user.username).toLowerCase()));
}

const LANG_CODES = SUPPORTED_LANGUAGES.map((l: any) => l.code);

function languageFor(chatId: number, text: string): string {
  const set = chatLanguage.get(chatId);
  if (set) return set;
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  if (/[ঀ-৿]/.test(text)) return 'bn';
  if (/[஀-௿]/.test(text)) return 'ta';
  if (/[ఀ-౿]/.test(text)) return 'te';
  return 'en';
}

// ---------- message → check ----------

export interface CheckRequest {
  kind: 'text' | 'media';
  text?: string;
  fileId?: string;
  fileSize?: number;
  mimeType?: string;
  mediaType?: 'image' | 'video' | 'audio';
  caption?: string;
}

/** What in a message can be checked. Exported for tests. */
export function requestFromMessage(m: any): CheckRequest | { unsupported: string } | null {
  if (!m) return null;
  const caption = typeof m.caption === 'string' ? m.caption.slice(0, 1000) : undefined;
  if (Array.isArray(m.photo) && m.photo.length) {
    const p = m.photo[m.photo.length - 1]; // largest size
    return { kind: 'media', mediaType: 'image', fileId: p.file_id, fileSize: p.file_size, mimeType: 'image/jpeg', caption };
  }
  if (m.video) return { kind: 'media', mediaType: 'video', fileId: m.video.file_id, fileSize: m.video.file_size, mimeType: m.video.mime_type || 'video/mp4', caption };
  if (m.animation) return { kind: 'media', mediaType: 'video', fileId: m.animation.file_id, fileSize: m.animation.file_size, mimeType: m.animation.mime_type || 'video/mp4', caption };
  if (m.document) {
    const mime = String(m.document.mime_type || '');
    if (mime.startsWith('image/')) return { kind: 'media', mediaType: 'image', fileId: m.document.file_id, fileSize: m.document.file_size, mimeType: mime, caption };
    if (mime.startsWith('video/')) return { kind: 'media', mediaType: 'video', fileId: m.document.file_id, fileSize: m.document.file_size, mimeType: mime, caption };
    if (mime.startsWith('audio/')) return { kind: 'media', mediaType: 'audio', fileId: m.document.file_id, fileSize: m.document.file_size, mimeType: mime, caption };
    return { unsupported: 'Only text, links, photos, videos and voice notes can be checked.' };
  }
  // Voice messages are OGG/Opus; forwarded audio files keep their own type
  if (m.voice) return { kind: 'media', mediaType: 'audio', fileId: m.voice.file_id, fileSize: m.voice.file_size, mimeType: m.voice.mime_type || 'audio/ogg', caption };
  if (m.audio) return { kind: 'media', mediaType: 'audio', fileId: m.audio.file_id, fileSize: m.audio.file_size, mimeType: m.audio.mime_type || 'audio/mpeg', caption };
  if (m.video_note) return { kind: 'media', mediaType: 'video', fileId: m.video_note.file_id, fileSize: m.video_note.file_size, mimeType: 'video/mp4', caption };
  if (m.sticker) return null;
  if (typeof m.text === 'string' && m.text.trim()) return { kind: 'text', text: m.text.trim().slice(0, 4000) };
  return null;
}

// ---------- reply formatting ----------

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const VERDICT_ICON: Record<string, string> = {
  'LIKELY TRUE': '✅',
  'LIKELY FALSE': '❌',
  MISLEADING: '⚠️',
  'PARTIALLY TRUE': '🟡',
  UNVERIFIED: '🔍',
  OPINION: '💬',
  SATIRE: '🎭',
  'MANIPULATED MEDIA': '🖼️❌',
};
const CONF: Record<string, string> = { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' };

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (min < 60) return `${min || 1} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** The verdict as a Telegram HTML message (well under the 4096-character limit). Exported for tests. */
export function formatResult(r: VerificationResult): string {
  const lines: string[] = [];
  lines.push(`${VERDICT_ICON[r.verdict] || '🔍'} <b>${esc(r.verdict)}</b> (${CONF[r.confidence] || 'low'} confidence)`);
  if (r.claim) lines.push(`\n<b>Claim:</b> ${esc(cut(r.claim, 220))}`);
  if (r.imageText?.hasText && r.imageText.attributedSource) lines.push(`<i>Image presented as coming from: ${esc(cut(r.imageText.attributedSource, 80))}</i>`);
  if (r.voiceText?.hasSpeech) {
    lines.push(`\n🎙️ <b>Heard in the voice note:</b> <i>"${esc(cut(r.voiceText.transcript, 300))}"</i>`);
    if (r.voiceText.attributedSource) lines.push(`<i>The speaker cites: ${esc(cut(r.voiceText.attributedSource, 80))} (naming a source is not evidence).</i>`);
  }
  if (r.summary) lines.push(`\n${esc(cut(r.summary, 700))}`);

  const p = r.media_forensics?.imagePipeline;
  if (p) {
    const conf = p.verdict === 'inconclusive' ? '' : ` (${p.confidence}%)`;
    lines.push(`\n<b>${r.inputType === 'video' ? 'Video' : 'Image'} checks:</b> ${esc(p.verdictLabel)}${conf}`);
  }

  const evidence = [...(r.contradicting_evidence || []), ...(r.supporting_evidence || [])].filter((e) => /^https?:\/\//.test(e.url)).slice(0, 3);
  const sources = evidence.length
    ? evidence.map((e) => ({ title: e.publisher || e.title, url: e.url }))
    : (r.sources || []).filter((s) => /^https?:\/\//.test(s.url)).slice(0, 3).map((s) => ({ title: s.publisher || s.title, url: s.url }));
  if (sources.length) {
    lines.push('\n<b>Sources:</b>');
    for (const s of sources) lines.push(`• <a href="${esc(s.url)}">${esc(cut(s.title || s.url, 60))}</a>`);
  }

  if (r.redFlags?.length) {
    lines.push('\n🚩 <b>Warning signs in this message:</b> ' + esc(r.redFlags.slice(0, 4).map((f) => f.label).join(' · ')));
    lines.push('<i>Warning signs are not proof, but they are typical of rumours and scams.</i>');
  }

  const m = r.rumourMatch;
  if (m?.reused) {
    lines.push(`\n🧠 <i>Rumour memory: this message is ${Math.round(m.similarity * 100)}% similar to a rumour checked ${ago(m.checkedAt)}; that result is shown. Send /recheck for a fresh check.</i>`);
  } else if (m) {
    lines.push(`\n🧠 <i>Seen before: a similar rumour ("${esc(cut(m.claim, 120))}") was rated ${esc(m.verdict)} ${ago(m.checkedAt)}${m.source ? ` (${esc(m.source.name)})` : ''}.</i>`);
  }

  const pm = r.photoMatch;
  if (pm) {
    lines.push(`\n🕘 <b>Recycled photo:</b> <i>this picture matches one checked ${ago(pm.checkedAt)} and rated ${esc(pm.verdict)} ("${esc(cut(pm.claim, 100))}"${pm.source ? `, ${esc(pm.source.name)}` : ''}). Old photos are often reshared with a new caption.</i>`);
  }

  if (r.cachedFrom) lines.push(`\n♻️ <i>Same content was checked ${ago(r.cachedFrom)}; reused that result. Send /recheck for a fresh check.</i>`);
  lines.push('\n<i>TruthCheck gives evidence, not certainty. Check the sources before sharing.</i>');
  return lines.join('\n');
}

const HELP = `<b>TruthCheck bot</b>
Send or forward me a claim, a link, a photo or screenshot, a short video or a voice note, and I will check it against published fact-checks and live news.

• Add a caption to a photo or video to say what it supposedly shows.
• Voice notes: I write down what is said and check the claim (I cannot tell whether the voice itself is real or cloned).
• In groups, reply to a message with /check, or write <code>/check claim text</code>.
• /lang hi (or en, hinglish, bn, ta, te, mr) sets the reply language.
• /recheck repeats your last check without using saved results.

What you send is processed by AI and checking services (Google Gemini, search and image-analysis providers). Don't send private information. Results are evidence, not proof.`;

// ---------- update handling ----------

async function downloadFile(fileId: string): Promise<Buffer> {
  const file = await tg<{ file_path?: string; file_size?: number }>('getFile', { file_id: fileId });
  if (!file.file_path) throw new Error('Telegram did not return a file path');
  if (file.file_size && file.file_size > MAX_DOWNLOAD_BYTES) throw new Error('too large');
  const res = await fetch(`${apiBase()}/file/bot${token()}/${file.file_path}`, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`file download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error('too large');
  return buf;
}

async function reply(chatId: number, replyTo: number | undefined, text: string): Promise<number | undefined> {
  const msg = await tg<{ message_id: number }>('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
  return msg?.message_id;
}

async function edit(chatId: number, messageId: number | undefined, text: string, replyTo?: number) {
  if (!messageId) {
    await reply(chatId, replyTo, text);
    return;
  }
  try {
    await tg('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  } catch (err) {
    console.warn('[Telegram] edit failed, sending a new message:', (err as Error).message);
    await reply(chatId, replyTo, text);
  }
}

async function runCheck(chatId: number, user: any, replyTo: number | undefined, req: CheckRequest, fresh: boolean) {
  const userKey = `tg:${user?.id ?? chatId}`;
  const at = Date.now();
  const wait = takeUserSlot(userKey, at);
  if (wait) {
    await reply(chatId, replyTo, `⏳ You have reached the limit of ${perUserLimit()} checks per hour. Try again in ${Math.ceil(wait / 60000)} min.`);
    return;
  }
  let mediaSlotAt: number | undefined;
  if (req.kind === 'media') {
    const limited = takeMediaSlot(userKey, at);
    if (limited) {
      refundUserSlot(userKey, at);
      await reply(chatId, replyTo, `⏳ Too many image, video and voice-note checks right now (limit ${mediaLimits().perUser} per hour). Try again in ${Math.ceil(limited.retryAfterSec / 60)} min.`);
      return;
    }
    mediaSlotAt = at;
  }
  lastRequest.set(chatId, req);

  // Log what kind of check runs and how long it takes, never the message itself
  const started = Date.now();
  const tag = `${req.kind === 'media' ? req.mediaType : 'text'} check (chat …${String(chatId).slice(-4)})`;
  console.log(`[Telegram] ${tag} started`);
  const status = await reply(chatId, replyTo, req.kind === 'media' ? (req.mediaType === 'audio' ? '🎙️ Listening and checking… voice notes take 10–40 seconds.' : '🔍 Checking… images and videos take 10–60 seconds.') : '🔍 Checking… this usually takes 10–30 seconds.').catch(() => undefined);
  tg('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

  try {
    const language = languageFor(chatId, req.text || req.caption || '');
    let content: string;
    let type: InputType;
    let claimContext: string | undefined;
    if (req.kind === 'media') {
      if (req.fileSize && req.fileSize > MAX_DOWNLOAD_BYTES) throw new Error('too large');
      const buf = await downloadFile(req.fileId!);
      // A data URL, never the Telegram file URL (it contains the bot token)
      content = `data:${req.mimeType || 'application/octet-stream'};base64,${buf.toString('base64')}`;
      type = req.mediaType!;
      claimContext = req.caption;
    } else {
      const text = req.text!;
      content = text;
      type = /^https?:\/\/\S+$/i.test(text) ? 'url' : 'social';
    }
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new CheckTimeoutError('check timed out')), checkTimeoutMs());
    });
    const { result, cached } = await Promise.race([runVerification(content, type, language, claimContext, { fresh }), deadline]).finally(
      () => clearTimeout(timer),
    );
    console.log(`[Telegram] ${tag} done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${result.verdict}${cached ? ' (reused)' : ''}`);
    if (cached) {
      refundUserSlot(userKey, at);
      if (mediaSlotAt !== undefined) refundMediaSlot(userKey, mediaSlotAt);
    }
    await persistResult(result, null).catch((err) => console.warn('[Telegram] could not save the result:', err?.message || err));
    await edit(chatId, status, formatResult(result), replyTo);
  } catch (err: any) {
    const tooLarge = /too large/.test(String(err?.message));
    const timedOut = err instanceof CheckTimeoutError;
    if (!tooLarge) console.warn(`[Telegram] ${tag} ${timedOut ? 'timed out' : 'failed'} after ${((Date.now() - started) / 1000).toFixed(1)}s:`, err?.message || err);
    await edit(
      chatId,
      status,
      tooLarge
        ? '⚠️ That file is larger than 20 MB, which bots can download. Send a shorter or compressed version.'
        : timedOut
          ? '⚠️ This check took too long (the AI or search services are slow right now). Send /recheck to try again.'
          : '⚠️ Sorry, the check failed. Please try again in a moment.',
      replyTo
    );
  }
}

/** Handles one update from getUpdates. Exported for tests. */
export async function handleUpdate(update: any): Promise<void> {
  const m = update?.message;
  if (!m?.chat) return;
  const chatId: number = m.chat.id;
  const isGroup = m.chat.type === 'group' || m.chat.type === 'supergroup';
  const text: string = typeof m.text === 'string' ? m.text.trim() : '';
  const cmd = text.match(/^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/);
  if (cmd && cmd[2] && botUsername && cmd[2].toLowerCase() !== botUsername.toLowerCase()) return; // another bot's command

  if (!isAllowed(m.from)) {
    if (!isGroup) await reply(chatId, m.message_id, 'Sorry, this TruthCheck bot is private.');
    return;
  }

  const command = cmd?.[1]?.toLowerCase();
  const arg = (cmd?.[3] || '').trim();

  if (command === 'start' || command === 'help') {
    await reply(chatId, undefined, HELP);
    return;
  }
  if (command === 'lang') {
    if (!arg) {
      await reply(chatId, m.message_id, `Reply language: <b>${esc(chatLanguage.get(chatId) || 'automatic (en, or the script you write in)')}</b>\nChoose with /lang followed by one of: ${LANG_CODES.join(', ')}`);
    } else if (LANG_CODES.includes(arg.toLowerCase())) {
      chatLanguage.set(chatId, arg.toLowerCase());
      await reply(chatId, m.message_id, `✅ I will reply in <b>${esc(arg.toLowerCase())}</b>.`);
    } else {
      await reply(chatId, m.message_id, `Unknown language. Use one of: ${LANG_CODES.join(', ')}`);
    }
    return;
  }
  if (command === 'recheck') {
    const last = lastRequest.get(chatId);
    if (!last) await reply(chatId, m.message_id, 'Nothing to re-check yet. Send me something to check first.');
    else await runCheck(chatId, m.from, m.message_id, last, true);
    return;
  }

  let target: any = null;
  let replyTo = m.message_id;
  if (command === 'check') {
    if (arg) target = { text: arg };
    else if (m.reply_to_message) {
      target = m.reply_to_message;
      replyTo = m.reply_to_message.message_id;
    } else {
      await reply(chatId, m.message_id, 'Reply to a message with /check, or write <code>/check claim text</code>.');
      return;
    }
  } else if (command) {
    if (!isGroup) await reply(chatId, m.message_id, 'Unknown command. Send /help for what I can do.');
    return;
  } else if (isGroup) {
    return; // groups: only /check
  } else {
    target = m;
  }

  const req = requestFromMessage(target);
  if (!req) return;
  if ('unsupported' in req) {
    await reply(chatId, replyTo, `ℹ️ ${req.unsupported}`);
    return;
  }
  if (req.kind === 'text') {
    // People often send just the bot's @name, or one word: nothing to fact-check, so don't spend a check on it
    const mention = botUsername ? new RegExp(`@${botUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi') : null;
    const rest = (mention ? req.text!.replace(mention, ' ') : req.text!).replace(/\s+/g, ' ').trim();
    if (!rest) {
      await reply(chatId, undefined, HELP);
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(rest) && rest.split(' ').length < 2) {
      await reply(chatId, replyTo, 'ℹ️ Send me the full claim or message to check, for example: <i>RBI is issuing a new ₹350 note</i>. You can also forward a message, a link, a photo or a video.');
      return;
    }
    req.text = rest;
  }
  await runCheck(chatId, m.from, replyTo, req, false);
}

// ---------- long polling ----------

let running = false;
let pollAbort: AbortController | null = null;
let active = 0;
const queue: any[] = [];

function enqueue(update: any) {
  queue.push(update);
  pump();
}

function pump() {
  while (active < MAX_CONCURRENT && queue.length) {
    const u = queue.shift();
    active++;
    handleUpdate(u)
      .catch((err) => console.warn('[Telegram] update failed:', err?.message || err))
      .finally(() => {
        active--;
        pump();
      });
  }
}

/** Starts the bot if TELEGRAM_BOT_TOKEN is set. Safe to call once at server start. */
// ---------- webhook mode (for hosts that sleep when idle, e.g. Render's free plan) ----------
//
// Long polling needs a server that is always running. In webhook mode Telegram sends each message to
// POST /api/telegram/webhook instead, which also wakes a sleeping server. Turn it on with TELEGRAM_MODE=webhook;
// the public address comes from TELEGRAM_WEBHOOK_BASE_URL or, on Render, RENDER_EXTERNAL_URL.

export const TELEGRAM_WEBHOOK_PATH = '/api/telegram/webhook';

export function telegramMode(): 'webhook' | 'polling' {
  return (process.env.TELEGRAM_MODE || '').trim().toLowerCase() === 'webhook' ? 'webhook' : 'polling';
}

function webhookBaseUrl(): string {
  return (process.env.TELEGRAM_WEBHOOK_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
}

/** Secret Telegram sends back in a header, so only Telegram can post updates. Derived from the token unless set. */
export function webhookSecret(): string {
  const set = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (set) return set;
  return createHash('sha256').update(`truthcheck-webhook:${token()}`).digest('hex').slice(0, 48);
}

const recentUpdateIds: number[] = [];
/** Telegram re-sends an update when the answer was slow; each update is handled once. */
function seenBefore(updateId: unknown): boolean {
  if (typeof updateId !== 'number') return false;
  if (recentUpdateIds.includes(updateId)) return true;
  recentUpdateIds.push(updateId);
  if (recentUpdateIds.length > 500) recentUpdateIds.shift();
  return false;
}

/** Express handler for POST /api/telegram/webhook: checks the secret, answers at once, then handles the update. */
export function telegramWebhookHandler(req: { headers: Record<string, any>; body: any }, res: { status: (n: number) => { json: (b: unknown) => void; end: () => void } }) {
  const given = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  const expected = webhookSecret();
  const valid =
    telegramMode() === 'webhook' &&
    telegramConfigured() &&
    given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!valid) return res.status(401).json({ error: 'Not allowed' });
  res.status(200).end(); // reply before the slow check, so Telegram does not resend the update
  const update = req.body;
  if (!update || seenBefore(update.update_id)) return;
  const m = update.message;
  const what = !m ? 'other' : m.text?.startsWith('/') ? 'command' : m.text ? 'text' : m.photo ? 'photo' : m.video ? 'video' : m.voice || m.audio ? 'voice' : 'other';
  console.log(`[Telegram] received ${what}${m?.chat ? ` (${m.chat.type} chat …${String(m.chat.id).slice(-4)})` : ''} via webhook`);
  enqueue(update);
}

async function registerCommands() {
  await tg('setMyCommands', {
    commands: [
      { command: 'check', description: 'Check a message (reply to it) or text' },
      { command: 'recheck', description: 'Repeat the last check without saved results' },
      { command: 'lang', description: 'Set the reply language' },
      { command: 'help', description: 'How to use TruthCheck' },
    ],
  }).catch(() => {});
}

let lastStartNetworkError = false;
let lastStartError = '';

/** For /api/health: whether the bot runs, in which mode, and the last start-up error (never the token). */
export function telegramStatus(): { configured: boolean; mode: 'webhook' | 'polling'; running: boolean; lastError?: string } {
  return { configured: telegramConfigured(), mode: telegramMode(), running, ...(lastStartError && !running ? { lastError: lastStartError } : {}) };
}
let retryTimer: NodeJS.Timeout | null = null;

/**
 * Starts the bot and, when Telegram could not be reached (network error at boot), keeps retrying: after 10 s, 30 s,
 * 1 min, then every 5 min. Configuration problems (no token, bad token, webhook used elsewhere) are not retried.
 */
export async function startTelegramBotWithRetry(delaysMs: number[] = [10_000, 30_000, 60_000], repeatMs = 5 * 60_000): Promise<void> {
  let attempt = 0;
  const tryOnce = async () => {
    lastStartNetworkError = false;
    const ok = await startTelegramBot();
    if (ok || !lastStartNetworkError) return;
    const wait = attempt < delaysMs.length ? delaysMs[attempt] : repeatMs;
    attempt++;
    console.warn(`[Telegram] will try to start again in ${Math.round(wait / 1000)} s.`);
    retryTimer = setTimeout(() => void tryOnce(), wait);
    retryTimer.unref?.();
  };
  await tryOnce();
}

export async function startTelegramBot(): Promise<boolean> {
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) return false;
  if (!telegramConfigured()) {
    console.warn('[Telegram] TELEGRAM_BOT_TOKEN does not look like a bot token (expected 123456789:ABC...); the bot is off.');
    return false;
  }
  if (running) return true;
  try {
    const me = await tg<{ username: string }>('getMe');
    botUsername = me.username;

    if (telegramMode() === 'webhook') {
      const base = webhookBaseUrl();
      if (!/^https:\/\//.test(base)) {
        console.warn('[Telegram] TELEGRAM_MODE=webhook needs a public https address (TELEGRAM_WEBHOOK_BASE_URL, or RENDER_EXTERNAL_URL on Render); the bot is off.');
        return false;
      }
      await tg('setWebhook', { url: base + TELEGRAM_WEBHOOK_PATH, secret_token: webhookSecret(), allowed_updates: ['message'] });
      await registerCommands();
      running = true;
      console.log(`  Telegram bot:  @${botUsername} (webhook: ${base}${TELEGRAM_WEBHOOK_PATH})`);
      return true;
    }

    // Long polling. If the bot already delivers to a webhook somewhere else (e.g. the deployed app), polling here
    // would have to remove it and break that deployment, so stay off instead.
    const info = await tg<{ url?: string }>('getWebhookInfo');
    if (info?.url) {
      console.warn(`[Telegram] the bot is set up with a webhook (${new URL(info.url).host}), probably your deployed app; not polling here. Use a different bot token for local testing.`);
      return false;
    }
    await registerCommands();
  } catch (err: any) {
    const code = err?.cause?.code || err?.cause?.message;
    lastStartError = `${err?.message || err}${code ? ` (${code})` : ''}`.replace(token(), '<token>').slice(0, 200);
    console.warn(`[Telegram] could not start: ${lastStartError}`);
    // A network error (not an answer from Telegram) is usually temporary: startTelegramBotWithRetry tries again
    lastStartNetworkError = !(err instanceof TelegramError);
    return false;
  }
  running = true;
  console.log(`  Telegram bot:  @${botUsername} (long polling)`);
  void pollLoop();
  return true;
}

async function pollLoop() {
  let offset = 0;
  let backoff = 1000;
  while (running) {
    pollAbort = new AbortController();
    try {
      const res = await fetch(`${apiBase()}/bot${token()}/getUpdates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offset, timeout: 30, allowed_updates: ['message'] }),
        signal: AbortSignal.any([pollAbort.signal, AbortSignal.timeout(45000)]),
      });
      const json: any = await res.json();
      if (!json.ok) {
        if (json.error_code === 409) console.warn('[Telegram] another copy of this bot is already polling (409). Only one server can run the bot.');
        else console.warn(`[Telegram] getUpdates failed (${json.error_code}): ${json.description}`);
        await new Promise((r) => setTimeout(r, json.error_code === 409 ? 30000 : backoff));
        backoff = Math.min(backoff * 2, 10000); // short cap: polling costs nothing, and a slow retry delays replies
        continue;
      }
      backoff = 1000;
      for (const u of json.result || []) {
        offset = Math.max(offset, u.update_id + 1);
        // One line per incoming message (its kind only, never the content), so delivery problems can be told apart from check problems
        const m = u.message;
        const what = !m ? Object.keys(u).filter((k) => k !== 'update_id').join(',') || 'unknown' : m.text?.startsWith('/') ? 'command' : m.text ? 'text' : m.photo ? 'photo' : m.video ? 'video' : m.voice || m.audio ? 'voice' : 'other';
        console.log(`[Telegram] received ${what}${m?.chat ? ` (${m.chat.type} chat …${String(m.chat.id).slice(-4)})` : ''}`);
        enqueue(u);
      }
    } catch (err: any) {
      if (!running) break;
      if (err?.name !== 'TimeoutError') console.warn('[Telegram] polling error:', err?.message || err);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 10000); // short cap: polling costs nothing, and a slow retry delays replies
    }
  }
}

export function stopTelegramBot() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  running = false;
  pollAbort?.abort();
}

/** Test hook: sets the bot username used to ignore other bots' commands. */
export function setBotUsernameForTesting(name: string) {
  botUsername = name;
}
