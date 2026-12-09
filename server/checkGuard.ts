/**
 * Hourly limits for text, link and social-post checks, so a public deployment cannot have its AI and search quota
 * used up by one visitor or a script. (Image and video checks have their own, stricter limits in mediaGuard.ts.)
 *
 *  - Visitors (not signed in): ANON_CHECKS_PER_HOUR per IP address (default 20).
 *  - Signed-in users:          USER_CHECKS_PER_HOUR per account (default 100).
 *  0 turns a limit off. Behind a proxy (Render, Railway, nginx) set TRUST_PROXY so the real client IP is used.
 */
import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from './routes/auth';

const HOUR = 3600_000;
const hits = new Map<string, number[]>();

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}

export function checkLimits() {
  return { anonymous: envInt('ANON_CHECKS_PER_HOUR', 20), user: envInt('USER_CHECKS_PER_HOUR', 100) };
}

/** Test hook. */
export function resetCheckLimits() {
  hits.clear();
}

/** Records one check for key; returns seconds to wait when the limit is reached, otherwise 0. */
export function takeCheckSlot(key: string, limit: number, now = Date.now()): number {
  if (limit <= 0) return 0;
  const recent = (hits.get(key) || []).filter((t) => now - t < HOUR);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return Math.max(1, Math.ceil((recent[0] + HOUR - now) / 1000));
  }
  recent.push(now);
  hits.set(key, recent);
  // Keep the map small: drop keys with no recent activity
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < HOUR)) hits.delete(k);
  return 0;
}

/** Express middleware: use after optionalAuth so signed-in users are counted per account. */
export function guardChecks(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const { anonymous, user } = checkLimits();
  const key = req.user?.userId ? `u:${req.user.userId}` : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
  const wait = takeCheckSlot(key, req.user?.userId ? user : anonymous);
  if (!wait) return next();
  const minutes = Math.ceil(wait / 60);
  res.setHeader('Retry-After', String(wait));
  res.status(429).json({
    error: req.user?.userId
      ? `You have reached the limit of ${user} checks per hour. Try again in ${minutes} min.`
      : `You have reached the limit of ${anonymous} checks per hour for visitors. Sign in for more, or try again in ${minutes} min.`,
  });
}
