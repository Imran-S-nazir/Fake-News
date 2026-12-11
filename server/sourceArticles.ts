import { SourceArticle } from '../src/types';
import { hostnameMatchesDomain, normalizeHostname } from './sourceVerification';

function httpUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/**
 * Maps NewsAPI `articles` to SourceArticle, keeping only real articles hosted on the requested domain.
 * Missing fields are left empty / undefined; nothing (dates, descriptions, images) is invented.
 */
export function extractNewsApiArticles(raw: unknown, domain: string): SourceArticle[] {
  if (!Array.isArray(raw)) return [];
  const out: SourceArticle[] = [];
  const seen = new Set<string>();
  for (const a of raw) {
    const title = typeof a?.title === 'string' ? a.title.trim() : '';
    // NewsAPI replaces taken-down items with "[Removed]"
    if (!title || title === '[Removed]') continue;
    const url = httpUrl(a.url);
    const host = url && normalizeHostname(url.hostname);
    if (!url || !host || !hostnameMatchesDomain(host, domain)) continue;
    if (seen.has(url.href)) continue;
    seen.add(url.href);

    const description = typeof a.description === 'string' && a.description.trim() !== '[Removed]' ? a.description.trim() : '';
    const publishedAt =
      typeof a.publishedAt === 'string' && !Number.isNaN(Date.parse(a.publishedAt)) ? a.publishedAt : undefined;
    const sourceName = typeof a.source?.name === 'string' && a.source.name.trim() ? a.source.name.trim() : host;

    out.push({
      title,
      description,
      url: url.href,
      publishedAt,
      source: sourceName,
      image: httpUrl(a.urlToImage)?.href,
    });
  }
  return out;
}

const NON_ARTICLE_SECTIONS =
  /^\/(tag|tags|topic|topics|section|sections|category|categories|author|authors|about|epaper|e-paper|subscribe|subscription|subscriptions|newsletter|newsletters|express-plus|login|signin|account|privacy|privacy-policy|terms|contact|contact-us|latest-news|sitemap|search)(\/|$)/i;

/**
 * True for a URL that looks like a single article: its last path part is a descriptive slug of at least three words
 * (e.g. /rbi-keeps-rates-unchanged) or contains an article number (e.g. /articleshow/123456.cms). Home pages, section
 * and tag lists, "about", ePaper and subscription pages are not articles.
 */
export function looksLikeArticle(url: URL): boolean {
  if (NON_ARTICLE_SECTIONS.test(url.pathname)) return false;
  const parts = url.pathname.split('/').filter(Boolean);
  if (!parts.length) return false;
  const last = parts[parts.length - 1].replace(/\.(html?|ece|cms|php|aspx?)$/i, '');
  const words = last.split(/[-_]+/).filter((w) => /[a-z]/i.test(w));
  return words.length >= 3 || /\d{5,}/.test(url.pathname);
}

/**
 * Maps a Tavily news search (topic "news", limited to one domain) to SourceArticle. Used when NewsAPI has nothing for
 * a site: NewsAPI does not index many Indian publishers (The Hindu, NDTV, Indian Express, Times of India return 0).
 * Only pages on the requested domain are kept, and nothing is invented: Tavily gives no images, so none are shown.
 */
export function extractTavilyArticles(raw: unknown, domain: string): SourceArticle[] {
  const results = Array.isArray((raw as any)?.results) ? (raw as any).results : [];
  const out: SourceArticle[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    const title = typeof r?.title === 'string' ? r.title.trim() : '';
    const url = httpUrl(r?.url);
    const host = url && normalizeHostname(url.hostname);
    if (!title || !url || !host || !hostnameMatchesDomain(host, domain) || seen.has(url.href)) continue;
    if (!looksLikeArticle(url)) continue;
    seen.add(url.href);
    const content = typeof r.content === 'string' ? r.content.replace(/\s+/g, ' ').trim() : '';
    const publishedAt =
      typeof r.published_date === 'string' && !Number.isNaN(Date.parse(r.published_date)) ? new Date(r.published_date).toISOString() : undefined;
    out.push({ title, description: content.slice(0, 300), url: url.href, publishedAt, source: host });
  }
  return out;
}

/** Recent news from one site through Tavily (topic "news", last 30 days). Throws on HTTP errors. */
export async function fetchTavilyArticles(domain: string, limit: number, apiKey: string): Promise<SourceArticle[]> {
  // Tavily sometimes answers a site-limited news search with nothing; a second, plainer query usually finds articles.
  let articles: SourceArticle[] = [];
  for (const query of [`latest news ${domain}`, 'news']) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        topic: 'news',
        days: 30,
        max_results: Math.min(limit + 4, 20),
        search_depth: 'basic',
        include_answer: false,
        include_domains: [domain],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Tavily responded with HTTP ${res.status}`);
    articles = extractTavilyArticles(await res.json(), domain);
    if (articles.length) break;
  }
  // Newest first; undated items last
  return articles.sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0)).slice(0, limit);
}
