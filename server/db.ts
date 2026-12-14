import { createClient, type Client, type InArgs, type Row } from '@libsql/client';
import path from 'path';
import { LEGACY_DEMO_VERIFICATION_IDS } from '../src/data/knowledgeBase';
import type { VerdictBreakdown, VerificationStats } from '../src/types';
import { verdictBucket } from './verdictBuckets';
import type { StoredResult } from './sourceUsage';

/**
 * Storage: a hosted Turso (libSQL) database when TURSO_DATABASE_URL is set, otherwise a local SQLite file
 * (TRUTHCHECK_DB_PATH, default ./truthcheck.db). Both use the same SQL. Free hosting such as Render's free plan wipes
 * local files on every restart, so a public deployment uses Turso.
 */
export function databaseTarget(): { url: string; storage: 'turso' | 'file' } {
  const remote = process.env.TURSO_DATABASE_URL?.trim();
  if (remote) return { url: remote, storage: 'turso' };
  const file = process.env.TRUTHCHECK_DB_PATH || path.join(process.cwd(), 'truthcheck.db');
  return { url: 'file:' + path.resolve(file).replace(/\\/g, '/'), storage: 'file' };
}

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: string;
  avatar_url?: string;
  created_at: string;
}

export interface VerificationRow {
  id: string;
  user_id?: string | null;
  input_type: string;
  input_content: string;
  language: string;
  verdict: string;
  confidence: string;
  claim: string;
  summary: string;
  result_json: string;
  created_at: string;
}

export interface BookmarkRow {
  id: string;
  user_id: string;
  verification_id: string;
  notes?: string;
  created_at: string;
}

let ready: Promise<Client> | null = null;

/** The database client, created and migrated on first use. */
export function getDatabase(): Promise<Client> {
  if (!ready) {
    ready = (async () => {
      const client = createClient({ url: databaseTarget().url, authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined });
      await initDatabase(client);
      return client;
    })().catch((err) => {
      ready = null; // let the next call try again (e.g. Turso briefly unreachable at startup)
      throw err;
    });
  }
  return ready;
}

async function run(sql: string, args: InArgs = []) {
  return (await getDatabase()).execute({ sql, args });
}
async function first<T = Row>(sql: string, args: InArgs = []): Promise<T | undefined> {
  return (await run(sql, args)).rows[0] as T | undefined;
}
async function all<T = Row>(sql: string, args: InArgs = []): Promise<T[]> {
  return (await run(sql, args)).rows as unknown as T[];
}

/**
 * For /api/health: proves the database can be read and written. persistentPath is true when the data survives
 * restarts: a Turso database, or a file path set explicitly (a persistent disk). Neither URL nor path is exposed.
 */
export async function databaseHealth(): Promise<{ ok: boolean; writable: boolean; storage: 'turso' | 'file'; persistentPath: boolean; users?: number; error?: string }> {
  const { storage } = databaseTarget();
  const persistentPath = storage === 'turso' || !!process.env.TRUTHCHECK_DB_PATH;
  try {
    const row = await first<{ n: number }>('SELECT COUNT(*) AS n FROM users');
    await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
      'last_health_check',
      new Date().toISOString(),
    ]);
    return { ok: true, writable: true, storage, persistentPath, users: Number(row?.n ?? 0) };
  } catch (err: any) {
    return { ok: false, writable: false, storage, persistentPath, error: String(err?.message || err).slice(0, 200) };
  }
}

async function initDatabase(db: Client) {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'analyst',
      avatar_url TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      input_type TEXT NOT NULL,
      input_content TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en',
      verdict TEXT NOT NULL,
      confidence TEXT NOT NULL,
      claim TEXT NOT NULL,
      summary TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      verification_id TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, verification_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (verification_id) REFERENCES verifications(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS result_cache (
      key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      value_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_verifications_user_id ON verifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_verifications_created_at ON verifications(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_user_id ON bookmarks(user_id);
    CREATE INDEX IF NOT EXISTS idx_result_cache_expires ON result_cache(expires_at);
    CREATE TABLE IF NOT EXISTS rumours (
      id TEXT PRIMARY KEY,
      language TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence TEXT NOT NULL,
      claim TEXT NOT NULL,
      match_text TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      times_seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_rumours_created_at ON rumours(created_at DESC);
    CREATE TABLE IF NOT EXISTS photo_memory (
      id TEXT PRIMARY KEY,
      fp_full TEXT NOT NULL,
      fp_centre TEXT NOT NULL,
      fp_mirrored TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence TEXT NOT NULL,
      claim TEXT NOT NULL,
      assessment TEXT,
      source_name TEXT,
      source_url TEXT,
      created_at TEXT NOT NULL,
      times_seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_photo_memory_created_at ON photo_memory(created_at DESC);
  `);

  // Foreign keys are not enforced (enabling them would make upserts cascade-delete bookmarks and reject saves for
  // unknown users), so referential cleanup is done in code. Remove bookmarks whose verification no longer exists.
  await db.execute('DELETE FROM bookmarks WHERE verification_id NOT IN (SELECT id FROM verifications)');

  // Older versions seeded 8 demo verifications with invented evidence and URLs. Remove any that remain
  // (only owner-less rows with those exact IDs), plus bookmarks pointing at them.
  const legacy = LEGACY_DEMO_VERIFICATION_IDS;
  const marks = legacy.map(() => '?').join(',');
  await db.execute({ sql: `DELETE FROM bookmarks WHERE verification_id IN (${marks})`, args: legacy });
  const removed = await db.execute({ sql: `DELETE FROM verifications WHERE user_id IS NULL AND id IN (${marks})`, args: legacy });
  if (removed.rowsAffected > 0) {
    console.log(`[DB] Removed ${removed.rowsAffected} legacy demo verification(s) that contained invented evidence.`);
  }
}

// User Helpers
export async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  return first<UserRow>('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [email]);
}

export async function findUserById(id: string): Promise<UserRow | undefined> {
  return first<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
}

export async function createUser(user: UserRow): Promise<void> {
  await run(
    `INSERT INTO users (id, name, email, password_hash, role, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [user.id, user.name, user.email, user.password_hash, user.role, user.avatar_url || null, user.created_at],
  );
}

/** Replaces a user's stored password hash (used to upgrade old hashes after a successful login). */
export async function updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
  await run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
}

// Verification Helpers
export async function saveVerification(row: VerificationRow): Promise<void> {
  await run(
    `INSERT INTO verifications (id, user_id, input_type, input_content, language, verdict, confidence, claim, summary, result_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       user_id = excluded.user_id, input_type = excluded.input_type, input_content = excluded.input_content,
       language = excluded.language, verdict = excluded.verdict, confidence = excluded.confidence, claim = excluded.claim,
       summary = excluded.summary, result_json = excluded.result_json, created_at = excluded.created_at`,
    [row.id, row.user_id || null, row.input_type, row.input_content, row.language, row.verdict, row.confidence, row.claim, row.summary, row.result_json, row.created_at],
  );
}

/**
 * Returns a stored setting, creating it with `create()` the first time. INSERT OR IGNORE keeps the first value
 * if two processes race, so every process ends up with the same one.
 */
export async function getOrCreateSetting(key: string, create: () => string): Promise<string> {
  await run('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)', [key, create()]);
  return String((await first<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]))!.value);
}

// There are no public verification records. Owner-less rows are anonymous checks: they are kept only for
// platform statistics and are readable by nobody.

export async function getVerifications(limit: number = 50, userId?: string | null): Promise<any[]> {
  // Signed-out callers have no history, and must never see other people's anonymous checks
  if (!userId) return [];
  const rows = await all<any>(`SELECT * FROM verifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, [userId, limit]);
  return rows.map((r: any) => {
    try {
      return parseStoredResult(r.result_json);
    } catch {
      return {
        id: r.id,
        inputType: r.input_type,
        inputContent: r.input_content,
        language: r.language,
        verdict: r.verdict,
        confidence: r.confidence,
        claim: r.claim,
        summary: r.summary,
        timestamp: r.created_at,
      };
    }
  });
}

export async function getVerificationById(id: string): Promise<any | null> {
  const row = await first<any>('SELECT * FROM verifications WHERE id = ?', [id]);
  if (!row) return null;
  try {
    return parseStoredResult(row.result_json);
  } catch {
    return { ...row };
  }
}

/** Returns the owning user id (null for anonymous records), or undefined when the record does not exist. */
export async function getVerificationOwner(id: string): Promise<string | null | undefined> {
  const row = await first<{ user_id: string | null }>('SELECT user_id FROM verifications WHERE id = ?', [id]);
  return row ? (row.user_id ?? null) : undefined;
}

/** True when the caller may read/bookmark the verification: only its signed-in owner. Anonymous checks belong to nobody. */
export async function canUserAccessVerification(id: string, userId?: string | null): Promise<boolean> {
  if (!userId) return false;
  const owner = await getVerificationOwner(id);
  return !!owner && owner === userId;
}

export async function deleteVerificationById(id: string): Promise<boolean> {
  await run('DELETE FROM bookmarks WHERE verification_id = ?', [id]);
  const res = await run('DELETE FROM verifications WHERE id = ?', [id]);
  return res.rowsAffected > 0;
}

export async function clearAllVerifications(userId?: string | null): Promise<boolean> {
  if (userId) {
    await run('DELETE FROM bookmarks WHERE verification_id IN (SELECT id FROM verifications WHERE user_id = ?)', [userId]);
    await run('DELETE FROM verifications WHERE user_id = ?', [userId]);
  } else {
    await run('DELETE FROM bookmarks');
    await run('DELETE FROM verifications');
  }
  return true;
}

// Dashboard statistics
const emptyBreakdown = (): VerdictBreakdown => ({ verified: 0, false: 0, misleading: 0, unverified: 0 });

/** Platform-wide verdict counts from saved verifications (legacy demo records are deleted at startup). */
export async function getVerificationStats(now: Date = new Date()): Promise<VerificationStats> {
  const totals = { ...emptyBreakdown(), total: 0 };
  const totalRows = await all<{ verdict: string; count: number }>(`SELECT verdict, COUNT(*) AS count FROM verifications GROUP BY verdict`);
  for (const r of totalRows) {
    const count = Number(r.count);
    totals.total += count;
    totals[verdictBucket(r.verdict)] += count;
  }

  // Last six calendar months in UTC, oldest first (created_at is an ISO timestamp)
  const months: VerificationStats['monthly'] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push({
      month: d.toISOString().slice(0, 7),
      label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
      ...emptyBreakdown(),
    });
  }
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const monthRows = await all<{ month: string; verdict: string; count: number }>(
    `SELECT substr(created_at, 1, 7) AS month, verdict, COUNT(*) AS count FROM verifications
     WHERE created_at >= ? GROUP BY month, verdict`,
    [`${months[0].month}-01`],
  );
  for (const r of monthRows) {
    const bucket = byMonth.get(r.month);
    if (bucket) bucket[verdictBucket(r.verdict)] += Number(r.count);
  }

  return { totals, monthly: months };
}

/** All saved verification results across every user, for aggregate source statistics only. */
export async function getRealVerificationResults(): Promise<StoredResult[]> {
  const rows = await all<{ verdict: string; created_at: string; result_json: string }>(`SELECT verdict, created_at, result_json FROM verifications`);
  return rows.map((r) => {
    let parsed: StoredResult = {};
    try {
      parsed = JSON.parse(r.result_json) || {};
    } catch {
      // unreadable JSON: still counts by its row-level verdict and date, with no sources
    }
    // Row columns are authoritative for verdict and date
    return { ...parsed, verdict: r.verdict as StoredResult['verdict'], timestamp: r.created_at };
  });
}

// Bookmarks
export async function addBookmark(userId: string, verificationId: string, notes?: string): Promise<void> {
  const id = `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  await run(
    `INSERT INTO bookmarks (id, user_id, verification_id, notes, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, verification_id) DO UPDATE SET notes = excluded.notes`,
    [id, userId, verificationId, notes || '', new Date().toISOString()],
  );
}

export async function removeBookmark(userId: string, verificationId: string): Promise<boolean> {
  const res = await run('DELETE FROM bookmarks WHERE user_id = ? AND verification_id = ?', [userId, verificationId]);
  return res.rowsAffected > 0;
}

export async function getBookmarksForUser(userId: string): Promise<any[]> {
  const rows = await all<any>(
    `SELECT b.id as bookmark_id, b.notes, b.created_at as bookmarked_at, v.result_json
     FROM bookmarks b
     JOIN verifications v ON b.verification_id = v.id
     -- Only the user's own records; rows saved before the ownership check never leak others' results
     WHERE b.user_id = ? AND v.user_id = b.user_id
     ORDER BY b.created_at DESC`,
    [userId],
  );
  return rows.map((r) => {
    try {
      const v = parseStoredResult(r.result_json);
      return { ...v, bookmarkId: r.bookmark_id, bookmarkedAt: r.bookmarked_at, notes: r.notes };
    } catch {
      return { ...r };
    }
  });
}

/**
 * Parses a stored verification and upgrades field names from older versions, so history saved before a rename
 * still displays. Throws on invalid JSON (callers fall back to the row's columns).
 *  - media_forensics.prnuAnalysis -> noiseAnalysis, and its sensorNoiseVariance -> noiseVariance
 *    (renamed because the check measures noise strength; it is not PRNU camera identification).
 */
export function parseStoredResult(json: string): any {
  const v = JSON.parse(json);
  const mf = v?.media_forensics;
  if (mf && mf.prnuAnalysis && !mf.noiseAnalysis) {
    const { sensorNoiseVariance, ...rest } = mf.prnuAnalysis;
    mf.noiseAnalysis = { ...rest, noiseVariance: rest.noiseVariance ?? sensorNoiseVariance };
    delete mf.prnuAnalysis;
  }
  return v;
}

// Rumour memory (server/rumourMemory.ts): debunked rumours remembered so reworded copies are recognised.
export interface RumourRow {
  id: string;
  language: string;
  verdict: string;
  confidence: string;
  claim: string;
  /** Normalised message text used for matching; never shown to other users. */
  match_text: string;
  result_json: string;
  created_at: string;
  times_seen: number;
}

export async function addRumour(row: RumourRow): Promise<void> {
  await run(
    `INSERT INTO rumours (id, language, verdict, confidence, claim, match_text, result_json, created_at, times_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    [row.id, row.language, row.verdict, row.confidence, row.claim, row.match_text, row.result_json, row.created_at, row.times_seen],
  );
}

export async function recentRumours(sinceIso: string, limit: number): Promise<RumourRow[]> {
  return all<RumourRow>('SELECT * FROM rumours WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?', [sinceIso, limit]);
}

export async function markRumourSeen(id: string): Promise<void> {
  await run('UPDATE rumours SET times_seen = times_seen + 1 WHERE id = ?', [id]);
}

// Photo memory (server/photoMemory.ts): fingerprints of flagged photos, so recycled copies are recognised.
// Only fingerprints and the earlier verdict are kept, never the picture.
export interface PhotoRow {
  id: string;
  fp_full: string;
  fp_centre: string;
  fp_mirrored: string;
  verdict: string;
  confidence: string;
  claim: string;
  assessment: string | null;
  source_name: string | null;
  source_url: string | null;
  created_at: string;
  times_seen: number;
}

export async function addPhoto(row: PhotoRow): Promise<void> {
  await run(
    `INSERT INTO photo_memory (id, fp_full, fp_centre, fp_mirrored, verdict, confidence, claim, assessment, source_name, source_url, created_at, times_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    [row.id, row.fp_full, row.fp_centre, row.fp_mirrored, row.verdict, row.confidence, row.claim, row.assessment, row.source_name, row.source_url, row.created_at, row.times_seen],
  );
}

export async function recentPhotos(sinceIso: string, limit: number): Promise<PhotoRow[]> {
  return all<PhotoRow>('SELECT * FROM photo_memory WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?', [sinceIso, limit]);
}

export async function markPhotoSeen(id: string): Promise<void> {
  await run('UPDATE photo_memory SET times_seen = times_seen + 1 WHERE id = ?', [id]);
}
