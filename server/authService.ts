import crypto from 'node:crypto';
import { findUserByEmail, findUserById, createUser, getOrCreateSetting, UserRow } from './db';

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

// Hash password with salt using PBKDF2
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, combinedHash: string): boolean {
  try {
    const [salt, originalHash] = combinedHash.split(':');
    if (!salt || !originalHash) return false;
    const testHash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');
    return crypto.timingSafeEqual(Buffer.from(testHash, 'hex'), Buffer.from(originalHash, 'hex'));
  } catch {
    return false;
  }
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
