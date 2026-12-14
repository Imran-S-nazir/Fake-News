import { NextFunction, Response } from 'express';
import { AuthenticatedRequest, requireAuth } from './routes/auth';

/**
 * Media analysis calls paid third-party APIs (AI classifier, Google Vision) and heavy local models (TruFor),
 * so it needs a signed-in user and is rate limited:
 *   - per user: MEDIA_RATE_LIMIT_PER_USER requests per window (default 20)
 *   - server-wide: MEDIA_RATE_LIMIT_GLOBAL requests per window (default 200). This bounds spend even if
 *     someone registers many accounts.
 * Window: MEDIA_RATE_WINDOW_MS (default 1 hour), rolling.
 * Counters live in memory, so they reset on restart and are per process (use Redis if you run several instances).
 */

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}

export function mediaLimits() {
  return {
    perUser: envInt('MEDIA_RATE_LIMIT_PER_USER', 20),
    global: envInt('MEDIA_RATE_LIMIT_GLOBAL', 200),
    windowMs: envInt('MEDIA_RATE_WINDOW_MS', 60 * 60 * 1000),
  };
}

const userHits = new Map<string, number[]>();
let globalHits: number[] = [];

/** Test hook. */
export function resetMediaRateLimits() {
  userHits.clear();
  globalHits = [];
}

/** Records a request if allowed. Returns null when allowed, otherwise the seconds until the next slot frees up. */
export function takeMediaSlot(userId: string, now = Date.now()): { retryAfterSec: number; scope: 'user' | 'global' } | null {
  const { perUser, global, windowMs } = mediaLimits();
  const cutoff = now - windowMs;
  const mine = (userHits.get(userId) || []).filter((t) => t > cutoff);
  globalHits = globalHits.filter((t) => t > cutoff);

  const wait = (oldest: number) => Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
  if (mine.length >= perUser) {
    userHits.set(userId, mine);
    return { retryAfterSec: wait(mine[0]), scope: 'user' };
  }
  if (globalHits.length >= global) {
    userHits.set(userId, mine);
    return { retryAfterSec: wait(globalHits[0]), scope: 'global' };
  }
  mine.push(now);
  globalHits.push(now);
  userHits.set(userId, mine);

  // Occasional sweep so users who stopped sending requests do not stay in memory
  if (userHits.size > 5000) {
    for (const [id, hits] of userHits) if (!hits.some((t) => t > cutoff)) userHits.delete(id);
  }
  return null;
}

/**
 * Gives back a slot taken by takeMediaSlot (used when the result came from the result cache, so no paid API was
 * called). Removes exactly the recorded timestamp, once.
 */
export function refundMediaSlot(userId: string, at: number) {
  const mine = userHits.get(userId);
  const i = mine ? mine.lastIndexOf(at) : -1;
  if (mine && i !== -1) mine.splice(i, 1);
  const g = globalHits.lastIndexOf(at);
  if (g !== -1) globalHits.splice(g, 1);
}

/** Refunds the media slot this request took, if any. */
export function refundMediaSlotFor(req: AuthenticatedRequest) {
  const slot = (req as any).mediaSlot as { userId: string; at: number } | undefined;
  if (slot) {
    refundMediaSlot(slot.userId, slot.at);
    (req as any).mediaSlot = undefined;
  }
}

function windowLabel(ms: number): string {
  if (ms === 3_600_000) return 'hour';
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} hours`;
  return `${Math.max(1, Math.round(ms / 60_000))} minutes`;
}

function formatWait(sec: number): string {
  return sec >= 120 ? `${Math.ceil(sec / 60)} minutes` : `${sec} seconds`;
}

/**
 * Middleware for routes that analyse media. `isMedia` decides per request (e.g. /verify only when inputType is image/video);
 * other requests pass through unchanged.
 */
export function guardMedia(isMedia: (req: AuthenticatedRequest) => boolean = () => true) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!isMedia(req)) return next();
    requireAuth(req, res, () => {
      const at = Date.now();
      const limited = takeMediaSlot(req.user!.userId, at);
      if (!limited) {
        (req as any).mediaSlot = { userId: req.user!.userId, at };
        return next();
      }
      res.set('Retry-After', String(limited.retryAfterSec));
      res.status(429).json({
        error:
          limited.scope === 'user'
            ? `You have reached the limit of ${mediaLimits().perUser} image, video and voice-note checks per ${windowLabel(mediaLimits().windowMs)}. Try again in ${formatWait(limited.retryAfterSec)}.`
            : `The server is handling too many image, video and voice-note checks right now. Try again in ${formatWait(limited.retryAfterSec)}.`,
      });
    });
  };
}
