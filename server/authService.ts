import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { getOrCreateSetting, UserRow } from './db';

// Values that have been published (old built-in default, .env.example placeholder). Anyone could forge tokens with them.
const PUBLISHED_SECRETS = new Set(['truthcheck-secure-auth-secret-key-2026', 'change-me-to-a-long-random-string']);
const MIN_SECRET_LENGTH = 32;
let cachedSecret: string | null = null;

/**
 * Secret for signing login tokens. Uses JWT_SECRET when it is strong; otherwise a random secret generated once
 * and stored in the database, so it survives restarts and is never a value anyone else knows.
 */
let loading: Promise<string> | null = null;
export async function initAuthSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;
  if (!loading) {
    loading = (async () => {
      const fromEnv = process.env.JWT_SECRET?.trim();
      if (fromEnv && fromEnv.length >= MIN_SECRET_LENGTH && !PUBLISHED_SECRETS.has(fromEnv)) return fromEnv;
      if (fromEnv) {
        console.warn(`[Auth] JWT_SECRET is ignored: it is shorter than ${MIN_SECRET_LENGTH} characters or a published example value. Using a generated secret.`);
      }
      return getOrCreateSetting('jwt_secret', () => crypto.randomBytes(48).toString('base64url'));
    })()
      .then((s) => (cachedSecret = s))
      .finally(() => (loading = null));
  }
  return loading;
}

/** The loaded secret. initAuthSecret() runs at startup and in the auth middleware, so it is ready before any token use. */
function jwtSecret(): string {
  if (!cachedSecret) throw new Error('Login secret not loaded yet (initAuthSecret was not awaited)');
  return cachedSecret;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar_url?: string;
  createdAt: string;
}

// Password hashing: PBKDF2-HMAC-SHA512 with a random 16-byte salt.
// New hashes look like "pbkdf2-sha512$210000$<salt>$<hash>" (base64url). The round count is stored with each hash,
// so it can be raised later without breaking old passwords. 210,000 rounds is the OWASP Password Storage Cheat Sheet
// minimum for PBKDF2-HMAC-SHA512. Older accounts have "<hex salt>:<hex hash>" made with 10,000 rounds; they still
// log in, and their hash is upgraded on that successful login (see needsRehash).
const HASH_SCHEME = 'pbkdf2-sha512';
export const PASSWORD_HASH_ITERATIONS = 210_000;
const LEGACY_ITERATIONS = 10_000;
const MAX_ITERATIONS = 10_000_000; // refuse absurd values from a corrupted row instead of hanging the server
const KEY_LENGTH = 64;
// Async pbkdf2 runs in Node's thread pool, so a slow free-tier CPU doesn't freeze other requests during a login.
const pbkdf2 = promisify(crypto.pbkdf2);

interface ParsedHash {
  iterations: number;
  salt: Buffer | string; // legacy hashes used the hex salt text itself as the salt
  hash: Buffer;
  legacy: boolean;
}

function parseHash(stored: string): ParsedHash | null {
  if (typeof stored !== 'string') return null;
  if (stored.startsWith(HASH_SCHEME + '$')) {
    const parts = stored.split('$');
    if (parts.length !== 4) return null;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return null;
    const salt = Buffer.from(parts[2], 'base64url');
    const hash = Buffer.from(parts[3], 'base64url');
    if (salt.length === 0 || hash.length !== KEY_LENGTH) return null;
    return { iterations, salt, hash, legacy: false };
  }
  const [salt, hex, extra] = stored.split(':');
  if (!salt || !hex || extra !== undefined || !/^[0-9a-f]+$/i.test(hex)) return null;
  const hash = Buffer.from(hex, 'hex');
  if (hash.length !== KEY_LENGTH) return null;
  return { iterations: LEGACY_ITERATIONS, salt, hash, legacy: true };
}

export async function hashPassword(password: string, iterations = PASSWORD_HASH_ITERATIONS): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await pbkdf2(password, salt, iterations, KEY_LENGTH, 'sha512');
  return `${HASH_SCHEME}$${iterations}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parsed = parseHash(stored);
    if (!parsed || typeof password !== 'string') return false;
    const test = await pbkdf2(password, parsed.salt, parsed.iterations, KEY_LENGTH, 'sha512');
    return crypto.timingSafeEqual(test, parsed.hash);
  } catch {
    return false;
  }
}

/** True when a stored hash is in the old format or uses fewer rounds than today's setting. */
export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  return !parsed || parsed.legacy || parsed.iterations < PASSWORD_HASH_ITERATIONS;
}

let dummyHash: Promise<string> | null = null;
/**
 * Runs a full-cost password check against a throwaway hash. Login calls it when the email is unknown, so an
 * unknown email takes as long as a wrong password and response times don't reveal which emails have accounts.
 */
export async function burnPasswordCheck(password: unknown): Promise<void> {
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString('hex'));
  await verifyPassword(typeof password === 'string' ? password : '', await dummyHash);
}

// Lightweight token sign / verify using HMAC SHA256
export function generateToken(payload: { userId: string; email: string; role: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60, // 7 days expiration
    })
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', jwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');

  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): { userId: string; email: string; role: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [header, body, signature] = parts;
    const expectedSignature = crypto
      .createHmac('sha256', jwtSecret())
      .update(`${header}.${body}`)
      .digest('base64url');

    const given = Buffer.from(signature);
    const expected = Buffer.from(expectedSignature);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null; // Expired
    }

    return {
      userId: decoded.userId,
      email: decoded.email,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

export function toPublicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatar_url: user.avatar_url,
    createdAt: user.created_at,
  };
}
