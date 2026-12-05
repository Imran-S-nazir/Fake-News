/**
 * Server-side live search used as evidence for verification (instead of Gemini's built-in
 * Google Search grounding, which needs a paid quota).
 *
 * Providers (each optional, run in parallel, each with its own time limit):
 *  - Google Fact Check Tools API  (GOOGLE_FACTCHECK_KEY): published fact-checks. A Gemini / AI Studio key does NOT
 *    work here (Google answers 401 "API keys are not supported by this API"), so there is no fallback to it.
 *  - Tavily  (TAVILY_API_KEY)        or  Brave Search (BRAVE_SEARCH_API_KEY): general web/news results
 *
 * Every result has a real URL returned by the provider; nothing is invented. A provider that fails is
 * skipped; one that reports a quota/auth error is paused for a while so users don't wait on it each time.
 */

export type WebEvidenceKind = 'fact-check' | 'web';
export type SearchProvider = 'google-factcheck' | 'tavily' | 'brave';

export interface WebEvidence {
  kind: WebEvidenceKind;
  provider: SearchProvider;
  title: string;
  url: string;
  publisher: string;
  snippet: string;
  publishedDate?: string;
  /** Publisher's own rating, for fact-checks (e.g. "False"). */
  rating?: string;
}

export interface WebSearchOutcome {
  results: WebEvidence[];
  /** Providers that answered successfully (even with zero results). */
  providers: SearchProvider[];
  /** Providers that were configured but failed or are paused. */
  failed: SearchProvider[];
}

const MAX_QUERY_CHARS = 300;
const MAX_SNIPPET_CHARS = 500;

function envMs(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}
const searchTimeoutMs = () => envMs('WEB_SEARCH_TIMEOUT_MS', 8_000);

const pausedUntil = new Map<SearchProvider, number>();
/** Test hook. */
export function resetSearchPausesForTesting() {
  pausedUntil.clear();
}

class ProviderHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function key(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function text(value: unknown, max = MAX_SNIPPET_CHARS): string {
  if (typeof value !== 'string') return '';
  const t = value.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function date(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && !Number.isNaN(Date.parse(value)) ? value.trim() : undefined;
}

async function getJson(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(searchTimeoutMs()) });
  if (!res.ok) {
    let detail = '';
    try {
      detail = text(await res.text(), 200);
    } catch {
      // ignore
    }
    throw new ProviderHttpError(res.status, `HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return res.json();
}

// ---------- Provider adapters (exported for tests) ----------

export function parseFactCheckResults(data: any): WebEvidence[] {
  const out: WebEvidence[] = [];
  for (const item of Array.isArray(data?.claims) ? data.claims : []) {
    const claimText = text(item?.text, 300);
    for (const review of Array.isArray(item?.claimReview) ? item.claimReview : []) {
      const url = cleanUrl(review?.url);
      const rating = text(review?.textualRating, 80);
      if (!url || !rating) continue;
      const publisher = text(review?.publisher?.name, 100) || text(review?.publisher?.site, 100) || hostname(url);
      out.push({
        kind: 'fact-check',
        provider: 'google-factcheck',
        title: text(review?.title, 200) || claimText || 'Fact check',
        url,
        publisher,
        snippet: `Claim reviewed: "${claimText}". ${publisher} rating: ${rating}.`,
        publishedDate: date(review?.reviewDate),
        rating,
      });
    }
  }
  return out;
}

export function parseTavilyResults(data: any): WebEvidence[] {
  const out: WebEvidence[] = [];
  for (const r of Array.isArray(data?.results) ? data.results : []) {
    const url = cleanUrl(r?.url);
    if (!url) continue;
    out.push({
      kind: 'web',
      provider: 'tavily',
      title: text(r?.title, 200) || hostname(url),
      url,
      publisher: hostname(url),
      snippet: text(r?.content),
      publishedDate: date(r?.published_date),
    });
  }
  return out;
}

export function parseBraveResults(data: any): WebEvidence[] {
  const out: WebEvidence[] = [];
  for (const r of Array.isArray(data?.web?.results) ? data.web.results : []) {
    const url = cleanUrl(r?.url);
    if (!url) continue;
    out.push({
      kind: 'web',
      provider: 'brave',
      title: text(r?.title, 200) || hostname(url),
      url,
      publisher: text(r?.profile?.name, 100) || hostname(url),
      // Brave marks query terms with <strong>; strip any markup
      snippet: text(String(r?.description || '').replace(/<[^>]*>/g, '')),
      publishedDate: date(r?.page_age),
    });
  }
  return out;
}

async function searchFactCheck(query: string, max: number): Promise<WebEvidence[]> {
  const apiKey = key('GOOGLE_FACTCHECK_KEY')!;
  const params = new URLSearchParams({ query, pageSize: String(max), key: apiKey });
  return parseFactCheckResults(await getJson(`https://factchecktools.googleapis.com/v1alpha1/claims:search?${params}`)).slice(0, max);
}

async function searchTavily(query: string, max: number): Promise<WebEvidence[]> {
  const data = await getJson('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key('TAVILY_API_KEY')}` },
    body: JSON.stringify({ query, max_results: max, search_depth: 'basic', include_answer: false }),
  });
  return parseTavilyResults(data).slice(0, max);
}

async function searchBrave(query: string, max: number): Promise<WebEvidence[]> {
  const params = new URLSearchParams({ q: query, count: String(max) });
  const data = await getJson(`https://api.search.brave.com/res/v1/web/search?${params}`, {
    headers: { accept: 'application/json', 'x-subscription-token': key('BRAVE_SEARCH_API_KEY')! },
  });
  return parseBraveResults(data).slice(0, max);
}

/** True when published fact-checks can be searched (needs its own GOOGLE_FACTCHECK_KEY). */
export function factCheckConfigured(): boolean {
  return !!key('GOOGLE_FACTCHECK_KEY');
}

/** Which providers are configured right now (Tavily is preferred over Brave when both keys are set). */
export function configuredSearchProviders(): SearchProvider[] {
  const list: SearchProvider[] = [];
  if (factCheckConfigured()) list.push('google-factcheck');
  if (key('TAVILY_API_KEY')) list.push('tavily');
  else if (key('BRAVE_SEARCH_API_KEY')) list.push('brave');
  return list;
}

const RUNNERS: Record<SearchProvider, (q: string, max: number) => Promise<WebEvidence[]>> = {
  'google-factcheck': searchFactCheck,
  tavily: searchTavily,
  brave: searchBrave,
};

/** Searches all configured providers in parallel. Never throws; returns whatever succeeded. */
export async function searchWebEvidence(query: string, { maxPerProvider = 5 } = {}): Promise<WebSearchOutcome> {
  const outcome: WebSearchOutcome = { results: [], providers: [], failed: [] };
  const q = query.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS);
  if (q.length < 3) return outcome;

  const providers = configuredSearchProviders();
  const settled = await Promise.all(
    providers.map(async (p) => {
      if ((pausedUntil.get(p) || 0) > Date.now()) return { p, ok: false as const };
      try {
        return { p, ok: true as const, results: await RUNNERS[p](q, maxPerProvider) };
      } catch (err: any) {
        const status = err instanceof ProviderHttpError ? err.status : undefined;
        // Bad key, API not enabled, or quota used up: retrying every request only adds delay.
        if (status === 401 || status === 403 || status === 429 || status === 432) {
          pausedUntil.set(p, Date.now() + envMs('WEB_SEARCH_PAUSE_MS', 15 * 60_000));
        }
        console.warn(`[WebSearch] ${p} failed: ${err?.name === 'TimeoutError' ? 'timed out' : String(err?.message || err).slice(0, 250)}`);
        return { p, ok: false as const };
      }
    })
  );

  const seen = new Set<string>();
  for (const s of settled) {
    if (!s.ok) {
      outcome.failed.push(s.p);
      continue;
    }
    outcome.providers.push(s.p);
    for (const r of s.results) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      outcome.results.push(r);
    }
  }
  return outcome;
}

export const PROVIDER_LABELS: Record<SearchProvider, string> = {
  'google-factcheck': 'Google Fact Check Tools',
  tavily: 'Tavily web search',
  brave: 'Brave web search',
};
