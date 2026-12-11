import crypto from 'crypto';
import { getDatabase } from './db';

/**
 * Reuses the result of an identical check instead of calling Gemini, the web search providers and the paid
 * media classifiers again.
 *
 *  - Identical = same kind of check, same normalised text (or the same media bytes), same language and claim,
 *    and the same server configuration (API keys, thresholds), so adding or changing a key never serves old results.
 *  - Text / URL / social results are kept RESULT_CACHE_TTL_HOURS (default 24: news moves); image / video results
 *    MEDIA_CACHE_TTL_HOURS (default 168: the file does not change). 0 disables either.
 *  - Failed, timed-out or partial results are never stored, so a retry really retries.
 *  - Identical requests that arrive while the first is still running share its work.
 * Stored in SQLite (table result_cache), so it survives restarts. Bump CACHE_VERSION when the analysis logic changes.
 */

// 2: images are now fact-checked on the text they contain
export const CACHE_VERSION = 7;
const MAX_VALUE_BYTES = 5 * 1024 * 1024;

function hours(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : fallback;
}

export function cacheTtlMs(kind: 'text' | 'media'): number {
  return (kind === 'media' ? hours('MEDIA_CACHE_TTL_HOURS', 168) : hours('RESULT_CACHE_TTL_HOURS', 24)) * 3600_000;
}

function maxEntries(): number {
  const v = Number(process.env.RESULT_CACHE_MAX_ENTRIES);
  return Number.isInteger(v) && v > 0 ? v : 1000;
}

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** Same text up to spacing (and case, except for URLs, whose paths are case-sensitive). */
export function normalizeForCache(text: string, type: string): string {
  const t = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  return type === 'url' ? t : t.toLowerCase();
}

export const hashMedia = (buffer: Buffer) => sha256(buffer);

/**
 * Everything in the configuration that changes what a check returns. Key values are hashed with the rest,
 * never stored: replacing a key (e.g. a broken one with a working one) changes the fingerprint.
 */
export function configFingerprint(): string {
  const names = [
    'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_SEARCH_GROUNDING', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'INDIA_FACTCHECK_SEARCH',
    'SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY', 'AI_CLASSIFIER_PROVIDER', 'GOOGLE_VISION_API_KEY',
    'TRUFOR_DIR', 'C2PA_TRUST_ANCHORS', 'IMAGE_AI_FAKE_THRESHOLD', 'IMAGE_AI_SUSPICIOUS_THRESHOLD', 'IMAGE_MANIPULATION_THRESHOLD',
    'IMAGE_MAX_CONFIDENCE', 'VIDEO_AI_FRAMES', 'VIDEO_DEEPFAKE_FRAMES',
  ];
  return sha256(names.map((n) => `${n}=${(process.env[n] || '').trim()}`).join('\n')).slice(0, 16);
}

export function cacheKey(parts: unknown[]): string {
  return sha256(JSON.stringify([CACHE_VERSION, configFingerprint(), ...parts]));
}

// The result_cache table is created with the other tables in db.ts
async function sql(statement: string, args: any[] = []) {
  return (await getDatabase()).execute({ sql: statement, args });
}

async function read(key: string, now: number): Promise<{ value: any; createdAt: number } | null> {
  const row = (await sql('SELECT value_json, created_at, expires_at FROM result_cache WHERE key = ?', [key])).rows[0] as unknown as
    | { value_json: string; created_at: number; expires_at: number }
    | undefined;
  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    await sql('DELETE FROM result_cache WHERE key = ?', [key]);
    return null;
  }
  try {
    const value = JSON.parse(String(row.value_json));
    await sql('UPDATE result_cache SET hits = hits + 1 WHERE key = ?', [key]);
    return { value, createdAt: Number(row.created_at) };
  } catch {
    return null;
  }
}

async function write(key: string, kind: string, value: unknown, ttlMs: number, now: number) {
  const json = JSON.stringify(value);
  if (json.length > MAX_VALUE_BYTES) return;
  const db = await getDatabase();
  await db.batch(
    [
      {
        sql: `INSERT INTO result_cache (key, kind, value_json, created_at, expires_at, hits) VALUES (?, ?, ?, ?, ?, 0)
              ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, created_at = excluded.created_at, expires_at = excluded.expires_at`,
        args: [key, kind, json, now, now + ttlMs],
      },
      { sql: 'DELETE FROM result_cache WHERE expires_at <= ?', args: [now] },
      { sql: 'DELETE FROM result_cache WHERE key NOT IN (SELECT key FROM result_cache ORDER BY created_at DESC LIMIT ?)', args: [maxEntries()] },
    ],
    'write',
  );
}

const inFlight = new Map<string, Promise<unknown>>();

export interface CacheOutcome<T> {
  value: T;
  hit: boolean;
  /** When the reused result was originally produced (ISO). */
  cachedAt?: string;
}

/**
 * Returns a stored result for `key` if there is a fresh one; otherwise runs `compute`, stores the result when
 * `cacheable` says it is complete, and returns it. `fresh` skips the lookup (the new result still replaces the old one).
 */
export async function withResultCache<T>(opts: {
  kind: string;
  key: string;
  ttlMs: number;
  fresh?: boolean;
  compute: () => Promise<T>;
  cacheable: (value: T) => boolean;
}): Promise<CacheOutcome<T>> {
  const { kind, key, ttlMs, fresh, compute, cacheable } = opts;
  if (ttlMs <= 0) return { value: await compute(), hit: false };

  if (!fresh) {
    // Identical request already running: share it (checked before and after the lookup, which is async)
    const early = inFlight.get(key) as Promise<T> | undefined;
    if (early) return { value: structuredClone(await early), hit: true };
    try {
      const found = await read(key, Date.now());
      if (found) return { value: found.value as T, hit: true, cachedAt: new Date(found.createdAt).toISOString() };
    } catch (err) {
      console.warn('[ResultCache] read failed:', (err as Error).message);
    }
    const running = inFlight.get(key) as Promise<T> | undefined;
    if (running) return { value: structuredClone(await running), hit: true };
  }

  const job = compute();
  inFlight.set(key, job);
  try {
    const value = await job;
    if (cacheable(value)) {
      try {
        await write(key, kind, value, ttlMs, Date.now());
      } catch (err) {
        console.warn('[ResultCache] write failed:', (err as Error).message);
      }
    }
    return { value, hit: false };
  } finally {
    if (inFlight.get(key) === job) inFlight.delete(key);
  }
}

// ---------- What counts as a complete result ----------

const INCOMPLETE = /timed out|failed for this check|could not be reached|AI visual inspection was unavailable|text in the image could not be read/i;

export function isCompleteForensics(m: any): boolean {
  if (!m) return false;
  const lim: string[] = m.limitations || [];
  if (lim.some((l) => /could not be downloaded/i.test(l) || INCOMPLETE.test(l))) return false;
  if ((m.imagePipeline?.signals || []).some((s: any) => s.status === 'error')) return false;
  return true;
}

export function isCompleteVerification(r: any): boolean {
  if (!r || r.analysisPerformed === false) return false;
  if ((r.limitations || []).some((l: string) => INCOMPLETE.test(l))) return false;
  if (r.media_forensics && !isCompleteForensics(r.media_forensics)) return false;
  return true;
}

/** A reused verification gets its own id and time (each user's history entry is separate) and says where it came from. */
export function asReusedVerification<T extends { id: string; timestamp: string }>(stored: T, cachedAt?: string): T & { cachedFrom?: string } {
  const copy = structuredClone(stored);
  return {
    ...copy,
    id: `tl-ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    cachedFrom: cachedAt || stored.timestamp,
  };
}

export async function resultCacheStats(): Promise<{ entries: number; hits: number }> {
  try {
    const row = (await sql('SELECT COUNT(*) AS entries, COALESCE(SUM(hits), 0) AS hits FROM result_cache WHERE expires_at > ?', [Date.now()])).rows[0] as unknown as {
      entries: number;
      hits: number;
    };
    return { entries: Number(row.entries), hits: Number(row.hits) };
  } catch {
    return { entries: 0, hits: 0 };
  }
}

/** Test hook / admin use. */
export async function clearResultCache() {
  await sql('DELETE FROM result_cache');
  inFlight.clear();
}
