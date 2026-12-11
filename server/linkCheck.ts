/**
 * Removes cited pages that no longer exist. Search indexes keep pages for a while after a site deletes them, so a
 * real search result can point to a page that now answers 404 Not Found or 410 Gone. Showing that as evidence looks
 * like an invented source, so such items are dropped.
 *
 * Only 404 and 410 count as "gone". Anything else (403 for bots, timeouts, network errors) keeps the item: many news
 * sites block automated requests although the page is fine. All links are checked in parallel with a short time limit
 * (EVIDENCE_LINK_TIMEOUT_MS, default 4 s) through safeFetch, so internal addresses are never contacted.
 * EVIDENCE_LINK_CHECK=off turns the check off. It is off by default inside the test runner, where evidence URLs are fake.
 */
import { safeFetch } from './safeFetch';

export type LinkStatus = (url: string) => Promise<number | null>;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 TruthCheck/2.5';

function timeoutMs(): number {
  const v = Number(process.env.EVIDENCE_LINK_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 4000;
}

const defaultStatus: LinkStatus = async (url) => {
  try {
    const res = await safeFetch(url, {
      statusOnly: true,
      timeoutMs: timeoutMs(),
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8' },
    });
    return res.status;
  } catch {
    return null; // unknown: keep the item
  }
};

let override: LinkStatus | null = null;
/** Test hook: replace the status lookup (null restores the default). */
export function setLinkStatusForTesting(fn: LinkStatus | null) {
  override = fn;
}

function enabled(): boolean {
  if (override) return true;
  if (/^(0|false|off|no)$/i.test(process.env.EVIDENCE_LINK_CHECK?.trim() || '')) return false;
  return !process.env.NODE_TEST_CONTEXT;
}

export const isGone = (status: number | null) => status === 404 || status === 410;

/** Returns the items whose page still exists (or could not be checked), and how many were removed. */
export async function dropDeadLinks<T extends { url: string }>(items: T[]): Promise<{ kept: T[]; removed: number }> {
  if (!items.length || !enabled()) return { kept: items, removed: 0 };
  const lookup = override || defaultStatus;
  const urls = Array.from(new Set(items.map((i) => i.url)));
  const statuses = new Map(await Promise.all(urls.map(async (u) => [u, await lookup(u).catch(() => null)] as const)));
  const kept = items.filter((i) => !isGone(statuses.get(i.url) ?? null));
  return { kept, removed: items.length - kept.length };
}
