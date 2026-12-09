import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import { LEGACY_DEMO_VERIFICATION_IDS } from '../src/data/knowledgeBase';
import type { VerdictBreakdown, VerificationStats } from '../src/types';
import { verdictBucket } from './verdictBuckets';
import type { StoredResult } from './sourceUsage';

// TRUTHCHECK_DB_PATH lets tests (or deployments) point at a different database file.
const DB_PATH = process.env.TRUTHCHECK_DB_PATH || path.join(process.cwd(), 'truthcheck.db');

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

let dbInstance: DatabaseSync | null = null;

/**
 * For /api/health: proves the database can be read and written. persistentPath is true when TRUTHCHECK_DB_PATH is set
 * (in production it should point to a persistent disk, otherwise accounts and history are lost on every redeploy).
 * The file path itself is not exposed.
 */
export function databaseHealth(): { ok: boolean; writable: boolean; persistentPath: boolean; users?: number; error?: string } {
  const persistentPath = !!process.env.TRUTHCHECK_DB_PATH;
  try {
    const db = getDatabase();
    const users = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      'last_health_check',
      new Date().toISOString(),
    );
    return { ok: true, writable: true, persistentPath, users };
  } catch (err: any) {
    return { ok: false, writable: false, persistentPath, error: String(err?.message || err).slice(0, 200) };
  }
}

export function getDatabase(): DatabaseSync {
  if (!dbInstance) {
    dbInstance = new DatabaseSync(DB_PATH);
    initDatabase(dbInstance);
  }
  return dbInstance;
}

function initDatabase(db: DatabaseSync) {
  // 1. Create Users Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'analyst',
      avatar_url TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // 2. Create Verifications Table
  db.exec(`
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
  `);

  // 3. Create Bookmarks Table
  db.exec(`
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
  `);

  // 4. Server settings (e.g. the generated login-token secret)
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // 5. Create Indexes
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_verifications_user_id ON verifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_verifications_created_at ON verifications(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bookmarks_user_id ON bookmarks(user_id);
  `);

  // SQLite foreign keys are not enabled on this connection (enabling them would make INSERT OR REPLACE
  // cascade-delete bookmarks and reject saves for unknown users), so referential cleanup is done in code.
  // Remove bookmarks whose verification no longer exists; they are invisible and cannot be restored.
  db.prepare('DELETE FROM bookmarks WHERE verification_id NOT IN (SELECT id FROM verifications)').run();

  // Older versions seeded 8 demo verifications with invented evidence and URLs. Remove any that remain
  // (only owner-less rows with those exact IDs), plus bookmarks pointing at them.
  const legacy = LEGACY_DEMO_VERIFICATION_IDS;
  const marks = legacy.map(() => '?').join(',');
  db.prepare(`DELETE FROM bookmarks WHERE verification_id IN (${marks})`).run(...legacy);
  const removed = db.prepare(`DELETE FROM verifications WHERE user_id IS NULL AND id IN (${marks})`).run(...legacy);
  if (Number(removed.changes) > 0) {
    console.log(`[DB] Removed ${removed.changes} legacy demo verification(s) that contained invented evidence.`);
  }
}

// User Helpers
export function findUserByEmail(email: string): UserRow | undefined {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email) as unknown as UserRow | undefined;
  return row;
}

export function findUserById(id: string): UserRow | undefined {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
  return row;
}

export function createUser(user: UserRow): void {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO users (id, name, email, password_hash, role, avatar_url, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(user.id, user.name, user.email, user.password_hash, user.role, user.avatar_url || null, user.created_at);
}

// Verification Helpers
export function saveVerification(row: VerificationRow): void {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO verifications (id, user_id, input_type, input_content, language, verdict, confidence, claim, summary, result_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      user_id = excluded.user_id, input_type = excluded.input_type, input_content = excluded.input_content,
      language = excluded.language, verdict = excluded.verdict, confidence = excluded.confidence, claim = excluded.claim,
      summary = excluded.summary, result_json = excluded.result_json, created_at = excluded.created_at
  `).run(
    row.id,
    row.user_id || null,
    row.input_type,
    row.input_content,
    row.language,
    row.verdict,
    row.confidence,
    row.claim,
    row.summary,
    row.result_json,
    row.created_at
  );
}

/**
 * Returns a stored setting, creating it with `create()` the first time. INSERT OR IGNORE keeps the first value
 * if two processes race, so every process ends up with the same one.
 */
export function getOrCreateSetting(key: string, create: () => string): string {
  const db = getDatabase();
  db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)').run(key, create());
  return (db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string }).value;
}

// There are no public verification records. Owner-less rows are anonymous checks: they are kept only for
// platform statistics and are readable by nobody.

export function getVerifications(limit: number = 50, userId?: string | null): any[] {
  const db = getDatabase();
  let rows: any[];
  if (userId) {
    rows = db.prepare(`
      SELECT * FROM verifications
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(userId, limit);
  } else {
    // Signed-out callers have no history, and must never see other people's anonymous checks
    rows = [];
  }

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

export function getVerificationById(id: string): any | null {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM verifications WHERE id = ?').get(id) as any;
  if (!row) return null;
  try {
    return parseStoredResult(row.result_json);
  } catch {
    return row;
  }
}

/** Returns the owning user id (null for public records), or undefined when the record does not exist. */
export function getVerificationOwner(id: string): string | null | undefined {
  const db = getDatabase();
  const row = db.prepare('SELECT user_id FROM verifications WHERE id = ?').get(id) as { user_id: string | null } | undefined;
  return row ? row.user_id : undefined;
}

/** True when the caller may read/bookmark the verification: only its signed-in owner. Anonymous checks belong to nobody. */
export function canUserAccessVerification(id: string, userId?: string | null): boolean {
  const owner = getVerificationOwner(id);
  return !!userId && !!owner && owner === userId;
}

export function deleteVerificationById(id: string): boolean {
  const db = getDatabase();
  db.prepare('DELETE FROM bookmarks WHERE verification_id = ?').run(id);
  const res = db.prepare('DELETE FROM verifications WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function clearAllVerifications(userId?: string | null): boolean {
  const db = getDatabase();
  if (userId) {
    db.prepare('DELETE FROM bookmarks WHERE verification_id IN (SELECT id FROM verifications WHERE user_id = ?)').run(userId);
    db.prepare('DELETE FROM verifications WHERE user_id = ?').run(userId);
  } else {
    db.prepare('DELETE FROM bookmarks').run();
    db.prepare('DELETE FROM verifications').run();
  }
  return true;
}

// Dashboard statistics
const emptyBreakdown = (): VerdictBreakdown => ({ verified: 0, false: 0, misleading: 0, unverified: 0 });

/** Platform-wide verdict counts from saved verifications (legacy demo records are deleted at startup). */
export function getVerificationStats(now: Date = new Date()): VerificationStats {
  const db = getDatabase();

  const totals = { ...emptyBreakdown(), total: 0 };
  const totalRows = db
    .prepare(`SELECT verdict, COUNT(*) AS count FROM verifications GROUP BY verdict`)
    .all() as Array<{ verdict: string; count: number }>;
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
  const monthRows = db
    .prepare(
      `SELECT substr(created_at, 1, 7) AS month, verdict, COUNT(*) AS count FROM verifications
       WHERE created_at >= ? GROUP BY month, verdict`
    )
    .all(`${months[0].month}-01`) as Array<{ month: string; verdict: string; count: number }>;
  for (const r of monthRows) {
    const bucket = byMonth.get(r.month);
    if (bucket) bucket[verdictBucket(r.verdict)] += Number(r.count);
  }

  return { totals, monthly: months };
}

/** All saved verification results across every user, for aggregate source statistics only. */
export function getRealVerificationResults(): StoredResult[] {
  const db = getDatabase();
  const rows = db.prepare(`SELECT verdict, created_at, result_json FROM verifications`).all() as Array<{
    verdict: string;
    created_at: string;
    result_json: string;
  }>;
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
export function addBookmark(userId: string, verificationId: string, notes?: string): void {
  const db = getDatabase();
  const id = `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  db.prepare(`
    INSERT INTO bookmarks (id, user_id, verification_id, notes, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, verification_id) DO UPDATE SET notes = excluded.notes
  `).run(id, userId, verificationId, notes || '', new Date().toISOString());
}

export function removeBookmark(userId: string, verificationId: string): boolean {
  const db = getDatabase();
  const res = db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND verification_id = ?').run(userId, verificationId);
  return Number(res.changes) > 0;
}

export function getBookmarksForUser(userId: string): any[] {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT b.id as bookmark_id, b.notes, b.created_at as bookmarked_at, v.result_json
    FROM bookmarks b
    JOIN verifications v ON b.verification_id = v.id
    -- Only public records or the user's own; rows saved before the ownership check never leak others' results
    WHERE b.user_id = ? AND v.user_id = b.user_id
    ORDER BY b.created_at DESC
  `).all(userId) as any[];

  return rows.map((r) => {
    try {
      const v = parseStoredResult(r.result_json);
      return { ...v, bookmarkId: r.bookmark_id, bookmarkedAt: r.bookmarked_at, notes: r.notes };
    } catch {
      return r;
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
