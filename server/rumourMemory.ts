/**
 * Rumour memory: remembers debunked rumours and recognises reworded copies of them.
 *
 * The same rumour comes back for years with small changes ("RBI releasing ₹350 note" -> "Reserve Bank to launch new
 * Rs 350 note"). After a check rates a message LIKELY FALSE or MISLEADING with real evidence, the rumour is remembered.
 * A new message that is very similar is answered from that earlier check at once (clearly labelled, with a re-check
 * option); a fairly similar one only gets a "seen before" note next to its own fresh check.
 *
 * Privacy: only rumours backed by a fact-checker or at least two retrieved sources are remembered (public claims, not
 * private messages), and other users only ever see the earlier result's claim, verdict, summary and sources, never the
 * text someone submitted.
 *
 * Matching: cosine similarity of character trigrams of the normalised text (robust to rewording, typos and Hinglish
 * spelling), combined with word overlap. Messages whose numbers differ (₹350 vs ₹500) are pushed apart, because the
 * number is often the whole claim.
 */
import type { VerificationResult, RumourMatch, Verdict, Confidence } from '../src/types';
import { addRumour, recentRumours, markRumourSeen, RumourRow } from './db';

const REMEMBER_VERDICTS = new Set<Verdict>(['LIKELY FALSE', 'MISLEADING']);

function envNum(name: string, fallback: number, min: number, max: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}
/** At or above this similarity the earlier check is reused (RUMOUR_REUSE_SIMILARITY, default 0.88: near-identical copies only; same-template rumours such as "free laptop" vs "free scooty" score about 0.8). */
export const reuseThreshold = () => envNum('RUMOUR_REUSE_SIMILARITY', 0.88, 0.5, 1);
/** At or above this similarity a "seen before" note is shown (RUMOUR_NOTE_SIMILARITY, default 0.55). */
export const noteThreshold = () => envNum('RUMOUR_NOTE_SIMILARITY', 0.55, 0.3, 1);
/** How long rumours are remembered (RUMOUR_MEMORY_DAYS, default 90; 0 turns rumour memory off). */
const memoryDays = () => envNum('RUMOUR_MEMORY_DAYS', 90, 0, 3650);
const MAX_REMEMBERED = 5000;

// ------------------------------------------------------------------ similarity
const STOPWORDS = new Set(
  (
    'a an the is are was were be been to of and or in on at for from by with as it its this that these those will would shall ' +
    'can could has have had do does did not no so very just also than then there here about into over please pls plz kindly ' +
    'forward forwarded share send all everyone every friends family group groups message msg news breaking urgent alert ' +
    'hai hain ka ki ke ko se me mein aur ye yeh woh wo bhi kya tha thi the jo ki ab sab sabko bhejo karo kar raha rahi rahe ' +
    'है हैं का की के को से में और यह वह भी क्या था थी थे जो अब सब सभी भेजें करें कर रहा रही रहे'
  ).split(/\s+/),
);

/** Lower-case, unify currency words, drop links, punctuation, emoji and filler words. Exported for tests. */
export function normaliseForMatch(text: string): string {
  return (text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(₹|\brs\.?|\binr\b|\brupees?\b|\brupaye\b|रुपये|रुपए)/g, ' rs ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w))
    .join(' ')
    .trim();
}

function trigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const padded = ` ${s} `;
  for (let i = 0; i + 3 <= padded.length; i++) {
    const g = padded.slice(i, i + 3);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const v of a.values()) na += v * v;
  for (const v of b.values()) nb += v * v;
  for (const [k, v] of a) dot += v * (b.get(k) || 0);
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const numbersIn = (s: string) => new Set((s.match(/\d{2,}/g) || []).map((n) => n.replace(/^0+/, '')));

/** Similarity of two already-normalised texts, 0 to 1. Exported for tests. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const cos = cosine(trigrams(a), trigrams(b));
  const wa = new Set(a.split(' '));
  const wb = new Set(b.split(' '));
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  // Overlap relative to the shorter message, so a short forward still matches a longer version of itself
  const overlap = inter / Math.max(1, Math.min(wa.size, wb.size));
  let score = 0.6 * cos + 0.4 * overlap;
  // Different numbers usually mean a different claim (₹350 vs ₹500 note, 15 vs 50 minutes)
  const na = numbersIn(a);
  const nb = numbersIn(b);
  if (na.size && nb.size && ![...na].some((n) => nb.has(n))) score *= 0.5;
  return Math.max(0, Math.min(1, score));
}

// ------------------------------------------------------------------ memory
interface Remembered {
  row: RumourRow;
  texts: string[]; // normalised message and claim
}
let memory: Remembered[] | null = null;
let loading: Promise<Remembered[]> | null = null;

/** Test hook. */
export function resetRumourMemory() {
  memory = null;
  loading = null;
}

const sinceIso = () => new Date(Date.now() - memoryDays() * 86_400_000).toISOString();

async function load(): Promise<Remembered[]> {
  if (memory) return memory;
  loading ??= recentRumours(sinceIso(), MAX_REMEMBERED)
    .then((rows) => (memory = rows.map((row) => ({ row, texts: [row.match_text, normaliseForMatch(row.claim)].filter(Boolean) }))))
    .finally(() => (loading = null));
  return loading;
}

const evidenceOf = (r: VerificationResult) => [...(r.contradicting_evidence || []), ...(r.supporting_evidence || [])];

/** True when a result is a public rumour worth remembering: debunked, confident, and backed by real sources. */
export function isRememberable(r: VerificationResult): boolean {
  if (r.analysisPerformed === false || r.cachedFrom || r.rumourMatch?.reused) return false;
  if (!REMEMBER_VERDICTS.has(r.verdict) || r.confidence === 'LOW') return false;
  if (r.inputType !== 'text' && r.inputType !== 'social' && r.inputType !== 'audio') return false;
  const ev = evidenceOf(r);
  return ev.some((e) => !!e.factChecker) || ev.length >= 2;
}

function sourceOf(r: VerificationResult): { name: string; url: string } | undefined {
  const ev = evidenceOf(r);
  const best = ev.find((e) => e.factChecker) || ev[0];
  return best ? { name: best.factChecker || best.publisher, url: best.url } : undefined;
}

/** Remembers a debunked rumour. Never throws: memory is an extra, not part of the check. */
export async function rememberRumour(result: VerificationResult, messageText: string): Promise<void> {
  try {
    if (!memoryDays() || !isRememberable(result)) return;
    const match_text = normaliseForMatch(messageText);
    if (match_text.length < 12) return;
    const mem = await load();
    // Already remembered (the same rumour, or one so close it would have been reused)
    if (mem.some((m) => m.row.language === result.language && m.texts.some((t) => similarity(t, match_text) >= reuseThreshold()))) return;
    // Input-specific panels (text read from an image, a voice transcript) belong to that input, not to later matches
    const { media_forensics, rumourMatch, redFlags, imageText, voiceText, ...stored } = result;
    void media_forensics; void rumourMatch; void redFlags; void imageText; void voiceText;
    const row: RumourRow = {
      id: `rum-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      language: result.language,
      verdict: result.verdict,
      confidence: result.confidence,
      claim: result.claim,
      match_text,
      result_json: JSON.stringify(stored),
      created_at: result.timestamp || new Date().toISOString(),
      times_seen: 0,
    };
    await addRumour(row);
    mem.unshift({ row, texts: [match_text, normaliseForMatch(row.claim)].filter(Boolean) });
    if (mem.length > MAX_REMEMBERED) mem.length = MAX_REMEMBERED;
  } catch (err: any) {
    console.warn('[Rumour memory] could not remember a rumour:', err?.message || err);
  }
}

export interface RumourHit {
  row: RumourRow;
  similarity: number;
}

/** The most similar remembered rumour in the same language, if at least the note threshold. Never throws. */
export async function findSimilarRumour(messageText: string, language: string): Promise<RumourHit | null> {
  try {
    if (!memoryDays()) return null;
    const text = normaliseForMatch(messageText);
    if (text.length < 12) return null;
    const since = sinceIso();
    let best: RumourHit | null = null;
    for (const m of await load()) {
      if (m.row.language !== language || m.row.created_at < since) continue;
      const s = Math.max(...m.texts.map((t) => similarity(text, t)));
      if (!best || s > best.similarity) best = { row: m.row, similarity: s };
    }
    return best && best.similarity >= noteThreshold() ? best : null;
  } catch (err: any) {
    console.warn('[Rumour memory] lookup failed:', err?.message || err);
    return null;
  }
}

function matchInfo(hit: RumourHit, reused: boolean, stored?: VerificationResult): RumourMatch {
  return {
    similarity: Math.round(hit.similarity * 100) / 100,
    reused,
    checkedAt: hit.row.created_at,
    claim: hit.row.claim,
    verdict: hit.row.verdict as Verdict,
    confidence: hit.row.confidence as Confidence,
    source: stored ? sourceOf(stored) : undefined,
    timesSeen: hit.row.times_seen + 1,
  };
}

/** The remembered check, reused for a new, very similar message (clearly labelled). */
export async function reuseRumour(hit: RumourHit, inputContent: string): Promise<VerificationResult | null> {
  try {
    const stored = JSON.parse(hit.row.result_json) as VerificationResult;
    await markRumourSeen(hit.row.id).catch(() => undefined);
    hit.row.times_seen += 1;
    const pct = Math.round(hit.similarity * 100);
    return {
      ...stored,
      id: `tl-ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      inputContent,
      rumourMatch: { ...matchInfo(hit, true, stored), timesSeen: hit.row.times_seen },
      limitations: [
        `Answered from rumour memory: this message is ${pct}% similar to a rumour checked on ${hit.row.created_at.slice(0, 10)}. Use "Re-check" to run a fresh analysis of this exact message.`,
        ...(stored.limitations || []),
      ],
    };
  } catch (err: any) {
    console.warn('[Rumour memory] could not reuse a rumour:', err?.message || err);
    return null;
  }
}

/** A "seen before" note for a fresh check (the earlier check is not reused). */
export function rumourNote(hit: RumourHit): RumourMatch {
  let stored: VerificationResult | undefined;
  try {
    stored = JSON.parse(hit.row.result_json);
  } catch {
    stored = undefined;
  }
  return matchInfo(hit, false, stored);
}
