/**
 * Known fact-checking organisations, with Indian fact-checkers first. Used to:
 *  - run a web search restricted to their sites (most viral Indian rumours have already been debunked by one of them),
 *  - put their articles first in the evidence the model reads,
 *  - label evidence from them as a fact-check by code, instead of trusting the model's own source classification.
 *
 * This is a list of organisations whose main work is fact-checking, not a reliability score. IFCN signatory status
 * changes over time, so it is deliberately not claimed here.
 */

export interface FactCheckerOrg {
  name: string;
  /** Registrable host, without "www.". Subdomains match too. */
  domain: string;
  /** For news sites with a fact-check section: only URLs under this path count as fact-checks. */
  pathPrefix?: string;
  region: 'IN' | 'global';
  /** 'official' = a government source (official denials and clarifications), not a fact-checking newsroom. */
  kind?: 'official';
  /**
   * Included in the site-restricted search. Sections of general news sites are not: a domain filter can't stop the
   * search returning their ordinary news, so they are only recognised when they turn up in other results.
   */
  searchable: boolean;
}

export const FACT_CHECKERS: FactCheckerOrg[] = [
  // India: dedicated fact-checking sites
  // Official: PIB publishes the government's own clarifications (PIB Fact Check posts mostly on social media)
  { name: 'Press Information Bureau (PIB)', domain: 'pib.gov.in', region: 'IN', kind: 'official', searchable: true },
  { name: 'Alt News', domain: 'altnews.in', region: 'IN', searchable: true },
  { name: 'BOOM', domain: 'boomlive.in', region: 'IN', searchable: true },
  { name: 'Factly', domain: 'factly.in', region: 'IN', searchable: true },
  { name: 'Vishvas News', domain: 'vishvasnews.com', region: 'IN', searchable: true },
  { name: 'Newschecker', domain: 'newschecker.in', region: 'IN', searchable: true },
  { name: 'Fact Crescendo', domain: 'factcrescendo.com', region: 'IN', searchable: true },
  { name: 'NewsMeter', domain: 'newsmeter.in', region: 'IN', searchable: true },
  { name: 'YouTurn', domain: 'youturn.in', region: 'IN', searchable: true },
  { name: 'DigitEye India', domain: 'digiteye.in', region: 'IN', searchable: true },
  { name: 'South Check', domain: 'southcheck.in', region: 'IN', searchable: true },
  { name: 'THIP Media', domain: 'thip.media', region: 'IN', searchable: true },
  // India: fact-check sections of news sites
  { name: 'India Today Fact Check', domain: 'indiatoday.in', pathPrefix: '/fact-check', region: 'IN', searchable: false },
  { name: 'Aaj Tak Fact Check', domain: 'aajtak.in', pathPrefix: '/fact-check', region: 'IN', searchable: false },
  { name: 'The Quint WebQoof', domain: 'thequint.com', pathPrefix: '/news/webqoof', region: 'IN', searchable: false },
  { name: 'NewsMobile Fact Check', domain: 'newsmobile.in', pathPrefix: '/fact-checker', region: 'IN', searchable: false },
  { name: 'PTI Fact Check', domain: 'ptinews.com', pathPrefix: '/fact-detail', region: 'IN', searchable: false },
  { name: 'Telugupost Fact Check', domain: 'telugupost.com', pathPrefix: '/fact-check', region: 'IN', searchable: false },
  // International fact-checkers that regularly cover India
  { name: 'AFP Fact Check', domain: 'factcheck.afp.com', region: 'global', searchable: true },
  { name: 'Reuters Fact Check', domain: 'reuters.com', pathPrefix: '/fact-check', region: 'global', searchable: false },
  { name: 'Snopes', domain: 'snopes.com', region: 'global', searchable: false },
  { name: 'PolitiFact', domain: 'politifact.com', region: 'global', searchable: false },
  { name: 'Full Fact', domain: 'fullfact.org', region: 'global', searchable: false },
];

/** The fact-checking organisation a URL belongs to, or null. Matches subdomains, and the path for news-site sections. */
export function matchFactChecker(url: string): FactCheckerOrg | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = u.pathname.toLowerCase();
  for (const org of FACT_CHECKERS) {
    if (host !== org.domain && !host.endsWith(`.${org.domain}`)) continue;
    if (org.pathPrefix && path !== org.pathPrefix && !path.startsWith(`${org.pathPrefix}/`)) continue;
    return org;
  }
  return null;
}

/** Domains for the site-restricted fact-checker search. */
export function searchableFactCheckerDomains(): string[] {
  return FACT_CHECKERS.filter((o) => o.searchable).map((o) => o.domain);
}

/** The extra fact-checker search is on by default; INDIA_FACTCHECK_SEARCH=off turns it off (it uses one more search credit per check). */
export function factCheckerSearchEnabled(): boolean {
  return (process.env.INDIA_FACTCHECK_SEARCH || '').trim().toLowerCase() !== 'off';
}
