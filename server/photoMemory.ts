import { VerificationResult, MediaForensicsReport, PhotoFingerprints, PhotoMatch, Verdict, Confidence } from '../src/types';
import { addPhoto, recentPhotos, markPhotoSeen, PhotoRow } from './db';
import { isTextImage } from './geminiService';

/**
 * Photo memory: recognises recycled photos. Old pictures are often reshared with a new false caption ("this is
 * yesterday's flood"), resized and recompressed by WhatsApp, cropped or mirrored. The Python worker computes
 * perceptual fingerprints (forensic_worker.py: a 64-bit DCT hash of the whole picture, its centre and its mirror
 * image) that barely change under those edits, unlike a file hash.
 *
 * Only photos an earlier check flagged are remembered (rated LIKELY FALSE, MISLEADING or MANIPULATED MEDIA, or judged
 * AI-generated or manipulated, with at least MEDIUM confidence), and only their fingerprints and verdict are kept,
 * never the picture. A match does not replace the new check: the new caption may be a different claim, so the earlier
 * verdict is shown as a note next to the fresh result.
 *
 * Screenshots and other text images are left out: chat screenshots share the same layout, so their fingerprints
 * look alike; rumour memory recognises their text instead.
 *
 * Measured on real photos: resizing, WhatsApp-style recompression and mirroring gave distance 0; borders and 8% crops
 * 2-6; brightening plus a caption strip 4-12; 15% crops 6-14; different photos 22-30. Matches are 10 or less.
 *   PHOTO_MEMORY_DAYS     how long flagged photos are remembered (default 180; 0 turns photo memory off)
 *   PHOTO_MATCH_DISTANCE  largest distance counted as the same photo (default 10, at most 16)
 */

const memoryDays = () => {
  const v = Number(process.env.PHOTO_MEMORY_DAYS);
  return Number.isFinite(v) && v >= 0 ? v : 180;
};
export const photoMatchDistance = () => {
  const v = Number(process.env.PHOTO_MATCH_DISTANCE);
  return Number.isFinite(v) && v >= 0 ? Math.min(v, 16) : 10;
};
const MAX_ROWS = 5000;

const FLAGGED_VERDICTS = new Set<Verdict>(['LIKELY FALSE', 'MISLEADING', 'MANIPULATED MEDIA']);
const FLAGGED_ASSESSMENTS = new Set<MediaForensicsReport['assessment']>(['Synthetic / AI-Generated', 'Potentially Manipulated', 'Synthetic / Digital Render']);

/** Number of differing bits between two 16-hex-digit fingerprints (64 when either is malformed). */
export function hammingDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return 64;
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/** The closest way two photos can match: same picture, one is a crop/border of the other, or a mirror image. */
export function comparePhotos(next: PhotoFingerprints, old: Pick<PhotoRow, 'fp_full' | 'fp_centre' | 'fp_mirrored'>): { distance: number; how: PhotoMatch['how'] } {
  const options: Array<{ distance: number; how: PhotoMatch['how'] }> = [
    { distance: hammingDistance(next.full, old.fp_full), how: 'same' },
    { distance: hammingDistance(next.full, old.fp_centre), how: 'cropped' },
    { distance: hammingDistance(next.centre, old.fp_full), how: 'cropped' },
    { distance: hammingDistance(next.mirrored, old.fp_full), how: 'mirrored' },
  ];
  return options.reduce((best, o) => (o.distance < best.distance ? o : best));
}

let cache: { at: number; rows: PhotoRow[] } | null = null;
async function load(): Promise<PhotoRow[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rows;
  const since = new Date(Date.now() - memoryDays() * 86_400_000).toISOString();
  const rows = await recentPhotos(since, MAX_ROWS);
  cache = { at: Date.now(), rows };
  return rows;
}
/** Test hook. */
export function resetPhotoMemoryCache() {
  cache = null;
}

export interface PhotoHit {
  row: PhotoRow;
  distance: number;
  how: PhotoMatch['how'];
}

/** The closest remembered flagged photo within the match distance, or null. Never throws. */
export async function findSimilarPhoto(fp: PhotoFingerprints | undefined): Promise<PhotoHit | null> {
  try {
    if (!fp || !memoryDays()) return null;
    const limit = photoMatchDistance();
    let best: PhotoHit | null = null;
    for (const row of await load()) {
      const c = comparePhotos(fp, row);
      if (c.distance <= limit && (!best || c.distance < best.distance)) best = { row, ...c };
    }
    return best;
  } catch (err: any) {
    console.warn('[Photo memory] lookup failed:', err?.message || err);
    return null;
  }
}

/** The match as shown to the user (and counts the sighting). */
export async function photoMatchFrom(hit: PhotoHit): Promise<PhotoMatch> {
  await markPhotoSeen(hit.row.id).catch(() => undefined);
  hit.row.times_seen += 1;
  return {
    distance: hit.distance,
    how: hit.how,
    checkedAt: hit.row.created_at,
    claim: hit.row.claim,
    verdict: hit.row.verdict as Verdict,
    confidence: hit.row.confidence as Confidence,
    ...(hit.row.assessment ? { assessment: hit.row.assessment as MediaForensicsReport['assessment'] } : {}),
    ...(hit.row.source_name && hit.row.source_url ? { source: { name: hit.row.source_name, url: hit.row.source_url } } : {}),
    timesSeen: hit.row.times_seen,
  };
}

interface PhotoRecord {
  fingerprints: PhotoFingerprints;
  verdict: Verdict;
  confidence: Confidence;
  claim: string;
  assessment?: MediaForensicsReport['assessment'];
  source?: { name: string; url: string };
}

function flaggedAssessment(f?: MediaForensicsReport): boolean {
  return !!f && FLAGGED_ASSESSMENTS.has(f.assessment) && f.confidence !== 'LOW';
}

/** What a verification would add to photo memory, or null when it should not be remembered. Exported for tests. */
export function photoRecordFromResult(r: VerificationResult): PhotoRecord | null {
  const f = r.media_forensics;
  if (r.inputType !== 'image' || r.analysisPerformed === false || r.cachedFrom || !f?.fingerprints) return null;
  if (isTextImage(r.imageText)) return null;
  const verdictFlagged = FLAGGED_VERDICTS.has(r.verdict) && r.confidence !== 'LOW';
  if (!verdictFlagged && !flaggedAssessment(f)) return null;
  const ev = [...(r.contradicting_evidence || []), ...(r.supporting_evidence || [])];
  const best = ev.find((e) => e.factChecker) || ev[0];
  return {
    fingerprints: f.fingerprints,
    verdict: verdictFlagged ? r.verdict : 'MANIPULATED MEDIA',
    confidence: verdictFlagged ? r.confidence : f.confidence,
    claim: r.claim || 'Photo',
    ...(flaggedAssessment(f) ? { assessment: f.assessment } : {}),
    ...(best ? { source: { name: best.factChecker || best.publisher, url: best.url } } : {}),
  };
}

/** The same for a Media Check report (no claim, so only the picture's own assessment counts). */
export function photoRecordFromReport(f: MediaForensicsReport): PhotoRecord | null {
  if (f.mediaType !== 'image' || f.cachedFrom || !f.fingerprints || !flaggedAssessment(f)) return null;
  return { fingerprints: f.fingerprints, verdict: 'MANIPULATED MEDIA', confidence: f.confidence, claim: `Photo judged ${f.assessment}`, assessment: f.assessment };
}

/** Remembers a flagged photo unless an equivalent one is already remembered. Never throws. */
export async function rememberPhoto(rec: PhotoRecord | null): Promise<void> {
  try {
    if (!rec || !memoryDays()) return;
    if ((await findSimilarPhoto(rec.fingerprints))?.distance === 0) return;
    const row: PhotoRow = {
      id: `pho-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fp_full: rec.fingerprints.full,
      fp_centre: rec.fingerprints.centre,
      fp_mirrored: rec.fingerprints.mirrored,
      verdict: rec.verdict,
      confidence: rec.confidence,
      claim: rec.claim.slice(0, 300),
      assessment: rec.assessment || null,
      source_name: rec.source?.name || null,
      source_url: rec.source?.url || null,
      created_at: new Date().toISOString(),
      times_seen: 0,
    };
    await addPhoto(row);
    if (cache) cache.rows.unshift(row);
  } catch (err: any) {
    console.warn('[Photo memory] could not remember a photo:', err?.message || err);
  }
}
