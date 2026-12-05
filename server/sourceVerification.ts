import { SourceClaimVerification } from '../src/types';

/**
 * Helpers for "has this source verified the claim?" (GET /api/claims/verify-by-source).
 *
 * A verification is attributed to a requested domain ONLY when a stored/remote record carries a
 * real article URL whose hostname belongs to that domain. Claim-text similarity alone, publisher
 * display names and substring checks are never enough, and no metadata is synthesised.
 *
 * Domain matching policy (deliberate):
 *  - Hostnames are compared case-insensitively, with a trailing dot and one leading "www." removed.
 *  - An article on a subdomain of the requested domain counts (factcheck.afp.com -> afp.com),
 *    but never the other way round (afp.com does NOT verify for factcheck.afp.com).
 *  - Subdomain matching is disabled when the requested domain looks like a public suffix
 *    (e.g. "co.uk", "gov.in"), which would otherwise match unrelated sites.
 *  - Matching is label-based, never substring-based: "evilsnopes.com" and "snopes.com.evil.net"
 *    do not match "snopes.com". IDN look-alikes are compared in punycode and so do not match.
 */

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOSTNAME_RE = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`);

// Common second-level labels used under country-code TLDs as public registries (co.uk, gov.in, com.au ...).
const PUBLIC_SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'nic', 'res', 'mil', 'ltd', 'plc', 'or', 'ne', 'go']);

/** Normalises a user-supplied domain or URL to a bare hostname, or returns null if it is not a valid public hostname. */
export function normalizeHostname(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;

  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`).hostname;
  } catch {
    return null;
  }

  host = host.replace(/\.$/, '').replace(/^www\./, '');
  if (!HOSTNAME_RE.test(host)) return null;
  // Reject bare IPs / numeric TLDs; a publisher domain needs an alphabetic TLD.
  if (!/[a-z]/.test(host.slice(host.lastIndexOf('.') + 1))) return null;
  return host;
}

function looksLikePublicSuffix(domain: string): boolean {
  const labels = domain.split('.');
  return labels.length === 2 && labels[1].length === 2 && PUBLIC_SECOND_LEVEL.has(labels[0]);
}

/** True when `host` is the requested domain or one of its subdomains (both already normalised). */
export function hostnameMatchesDomain(host: string, domain: string): boolean {
  if (!host || !domain) return false;
  if (host === domain) return true;
  if (looksLikePublicSuffix(domain)) return false;
  return host.endsWith(`.${domain}`);
}

/**
 * Hostname of a genuine article URL: http(s) only, with a path beyond the homepage.
 * A bare homepage ("https://snopes.com") does not identify a specific verification.
 */
export function articleHostname(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.pathname === '/' || parsed.pathname === '') return null;
  return normalizeHostname(parsed.hostname);
}

function validDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return Number.isNaN(Date.parse(value)) ? undefined : value.trim();
}

/**
 * Filters Google Fact Check Tools `claims:search` results to reviews actually published on the
 * requested domain (checked on every claimReview, by review URL hostname).
 */
export function extractFactCheckApiVerifications(claims: unknown, domain: string): SourceClaimVerification[] {
  const out: SourceClaimVerification[] = [];
  if (!Array.isArray(claims)) return out;
  for (const item of claims) {
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    const reviews = Array.isArray(item.claimReview) ? item.claimReview : [];
    for (const review of reviews) {
      const host = articleHostname(review?.url);
      if (!host || !hostnameMatchesDomain(host, domain)) continue;
      const rating = typeof review.textualRating === 'string' ? review.textualRating.trim() : '';
      if (!rating) continue;
      const pubName = typeof review.publisher?.name === 'string' ? review.publisher.name.trim() : '';
      const pubSite = typeof review.publisher?.site === 'string' ? review.publisher.site.trim() : '';
      out.push({
        title: text,
        rating,
        url: review.url.trim(),
        publisher: pubName || pubSite || host,
        date: validDate(review.reviewDate),
        claimant: typeof item.claimant === 'string' && item.claimant.trim() ? item.claimant.trim() : undefined,
      });
    }
  }
  return out;
}

/** Removes duplicates of the same article reviewing the same claim. */
export function dedupeVerifications(list: SourceClaimVerification[]): SourceClaimVerification[] {
  const seen = new Set<string>();
  return list.filter((v) => {
    const key = `${v.title.toLowerCase()}|${v.url.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
