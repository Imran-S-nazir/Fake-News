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
