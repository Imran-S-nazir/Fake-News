import { CURATED_SOURCES } from '../src/data/knowledgeBase';
import type { SourceIntelligenceEntry, SourceProfile, SourceUsage, VerificationResult } from '../src/types';
import { normalizeHostname, hostnameMatchesDomain } from './sourceVerification';
import { verdictBucket } from './verdictBuckets';

/** The parts of a stored verification this module reads. Old rows may be missing any of them. */
export type StoredResult = Partial<Pick<VerificationResult, 'id' | 'timestamp' | 'verdict' | 'sources' | 'supporting_evidence' | 'contradicting_evidence'>>;

const emptyUsage = (): SourceUsage => ({
  citedIn: 0,
  supportingEvidence: 0,
  contradictingEvidence: 0,
  claimVerdicts: { verified: 0, false: 0, misleading: 0, unverified: 0 },
  lastCitedAt: null,
});

function hostOf(url: unknown): string | null {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) return null;
  return normalizeHostname(url);
}

/**
 * Builds the Source Intelligence list from real verifications: every curated source (cited or not) plus
 * every other domain that appeared as a source or evidence URL. Curated sources also absorb their subdomains.
 * Sorted by how many verifications cited them.
 */
export function buildSourceIntelligence(results: StoredResult[], curated: SourceProfile[] = CURATED_SOURCES): SourceIntelligenceEntry[] {
  const entries = new Map<string, SourceIntelligenceEntry>();
  const publisherNames = new Map<string, Map<string, number>>();

  for (const p of curated) entries.set(p.domain, { ...p, curated: true, usage: emptyUsage() });

  const keyFor = (host: string): string => curated.find((p) => hostnameMatchesDomain(host, p.domain))?.domain ?? host;

  const entryFor = (key: string): SourceIntelligenceEntry => {
    let e = entries.get(key);
    if (!e) {
      e = { id: `seen-${key}`, publisher: key, domain: key, sourceType: 'Seen in Verifications', curated: false, usage: emptyUsage() };
      entries.set(key, e);
    }
    return e;
  };

  for (const r of results) {
    const cited = new Set<string>();
    const note = (url: unknown, publisher: unknown): string | null => {
      const host = hostOf(url);
      if (!host) return null;
      const key = keyFor(host);
      cited.add(key);
      if (typeof publisher === 'string' && publisher.trim()) {
        const names = publisherNames.get(key) ?? new Map<string, number>();
        names.set(publisher.trim(), (names.get(publisher.trim()) ?? 0) + 1);
        publisherNames.set(key, names);
      }
      return key;
    };

    for (const s of Array.isArray(r.sources) ? r.sources : []) note(s?.url, s?.publisher);
    for (const ev of Array.isArray(r.supporting_evidence) ? r.supporting_evidence : []) {
      const key = note(ev?.url, ev?.publisher);
      if (key) entryFor(key).usage.supportingEvidence++;
    }
    for (const ev of Array.isArray(r.contradicting_evidence) ? r.contradicting_evidence : []) {
      const key = note(ev?.url, ev?.publisher);
      if (key) entryFor(key).usage.contradictingEvidence++;
    }

    for (const key of cited) {
      const u = entryFor(key).usage;
      u.citedIn++;
      u.claimVerdicts[verdictBucket(r.verdict)]++;
      if (r.timestamp && (!u.lastCitedAt || r.timestamp > u.lastCitedAt)) u.lastCitedAt = r.timestamp;
    }
  }

  // Name domains seen only in verifications after the publisher label used most often for them
  for (const e of entries.values()) {
    if (e.curated) continue;
    const names = publisherNames.get(e.domain);
    if (names) e.publisher = [...names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  }

  return [...entries.values()].sort(
    (a, b) => b.usage.citedIn - a.usage.citedIn || Number(b.curated) - Number(a.curated) || a.publisher.localeCompare(b.publisher)
  );
}
