/**
 * Limits on password guessing and mass sign-ups.
 *
 *  - Failed logins per e-mail address: LOGIN_FAILURES_PER_EMAIL in 15 minutes (default 10). Counts unknown e-mails
 *    too, so the lock itself does not reveal which e-mails have accounts. A successful login clears the count.
 *  - Failed logins per IP address: LOGIN_FAILURES_PER_IP in 15 minutes (default 30; higher because a college or
 *    office network shares one address).
 *  - New accounts per IP address: REGISTRATIONS_PER_IP_PER_HOUR (default 10), so a script cannot create many
 *    accounts to get around the per-account check limits.
 *  0 turns a limit off. Counts are kept in memory: they reset when the server restarts, which is fine for one server.
 *  Locked requests are refused before any password hashing, so guessing also cannot be used to load the CPU.
 */
const LOGIN_WINDOW_MS = 15 * 60_000;
const REGISTER_WINDOW_MS = 60 * 60_000;
const MAX_KEYS = 10_000;

const failures = new Map<string, number[]>();
const registrations = new Map<string, number[]>();

function envInt(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}

export function loginLimits() {
  return {
    perEmail: envInt('LOGIN_FAILURES_PER_EMAIL', 10),
    perIp: envInt('LOGIN_FAILURES_PER_IP', 30),
    registrationsPerIp: envInt('REGISTRATIONS_PER_IP_PER_HOUR', 10),
  };
}

/** Test hook. */
export function resetLoginLimits() {
  failures.clear();
  registrations.clear();
}

function recent(map: Map<string, number[]>, key: string, windowMs: number, now: number): number[] {
  const list = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length) map.set(key, list);
  else map.delete(key);
  return list;
}

function prune(map: Map<string, number[]>, windowMs: number, now: number) {
  if (map.size <= MAX_KEYS) return;
  for (const [k, v] of map) if (!v.some((t) => now - t < windowMs)) map.delete(k);
  // Still too big (a flood of distinct keys): drop the oldest entries rather than grow without bound
  for (const k of map.keys()) {
    if (map.size <= MAX_KEYS) break;
    map.delete(k);
  }
}

/** Seconds until the oldest counted attempt leaves the window, when the limit is reached; otherwise 0. */
function waitFor(list: number[], limit: number, windowMs: number, now: number): number {
  if (limit <= 0 || list.length < limit) return 0;
  return Math.max(1, Math.ceil((list[list.length - limit] + windowMs - now) / 1000));
}

const emailKey = (email: string) => `e:${email.trim().toLowerCase()}`;
const ipKey = (ip: string) => `i:${ip}`;

/** Seconds the caller must wait before another login attempt for this e-mail or from this IP; 0 if allowed. */
export function loginLockedFor(email: string, ip: string, now = Date.now()): number {
  const { perEmail, perIp } = loginLimits();
  return Math.max(
    waitFor(recent(failures, emailKey(email), LOGIN_WINDOW_MS, now), perEmail, LOGIN_WINDOW_MS, now),
    waitFor(recent(failures, ipKey(ip), LOGIN_WINDOW_MS, now), perIp, LOGIN_WINDOW_MS, now),
  );
}

export function recordLoginFailure(email: string, ip: string, now = Date.now()) {
  for (const key of [emailKey(email), ipKey(ip)]) {
    const list = recent(failures, key, LOGIN_WINDOW_MS, now);
    list.push(now);
    failures.set(key, list);
  }
  prune(failures, LOGIN_WINDOW_MS, now);
}

/** A correct password clears that e-mail's failures. The IP count is kept, so one known account cannot reset it. */
export function recordLoginSuccess(email: string) {
  failures.delete(emailKey(email));
}

/** Records a registration attempt from this IP; returns seconds to wait when the hourly limit is reached, otherwise 0. */
export function takeRegistrationSlot(ip: string, now = Date.now()): number {
  const { registrationsPerIp } = loginLimits();
  if (registrationsPerIp <= 0) return 0;
  const list = recent(registrations, ipKey(ip), REGISTER_WINDOW_MS, now);
  const wait = waitFor(list, registrationsPerIp, REGISTER_WINDOW_MS, now);
  if (wait) return wait;
  list.push(now);
  registrations.set(ipKey(ip), list);
  prune(registrations, REGISTER_WINDOW_MS, now);
  return 0;
}

export function minutesText(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  return m <= 1 ? '1 minute' : `${m} minutes`;
}
