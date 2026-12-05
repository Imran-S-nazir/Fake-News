import type { VerdictBreakdown } from '../src/types';

/** How the 8 verdicts are grouped on the Source Intelligence dashboard. */
const VERDICT_BUCKETS: Record<string, keyof VerdictBreakdown> = {
  'LIKELY TRUE': 'verified',
  'LIKELY FALSE': 'false',
  'MANIPULATED MEDIA': 'false',
  MISLEADING: 'misleading',
  'PARTIALLY TRUE': 'misleading',
  UNVERIFIED: 'unverified',
  OPINION: 'unverified',
  SATIRE: 'unverified',
};

export function verdictBucket(verdict: unknown): keyof VerdictBreakdown {
  return (typeof verdict === 'string' && VERDICT_BUCKETS[verdict]) || 'unverified';
}
