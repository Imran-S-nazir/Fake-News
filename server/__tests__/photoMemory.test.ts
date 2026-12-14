import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-photo-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of [
  'GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'BACKUP_AI_API_KEY', 'SIGHTENGINE_API_USER',
  'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY', 'GOOGLE_VISION_API_KEY', 'TRUFOR_DIR', 'PHOTO_MEMORY_DAYS', 'PHOTO_MATCH_DISTANCE',
]) delete process.env[k];
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const pm = await import('../photoMemory');
const { runVerification } = await import('../verification');
const { runForensicWorker } = await import('../forensicWorker');
const { setGeminiClientForTesting, resetGeminiModelPauses } = await import('../geminiService');
const { clearResultCache } = await import('../resultCache');
import type { VerificationResult, PhotoFingerprints } from '../../src/types';

const PHOTO = (n: string) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'photo', `${n}.jpg`));
const GRADIENT = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'c2pa', 'plain.jpg'));
const dataUrl = (b: Buffer) => `data:image/jpeg;base64,${b.toString('base64')}`;

/** Flips n bits of a fingerprint (to build near and far copies). */
function flip(fp: string, n: number): string {
  let v = BigInt(`0x${fp}`);
  for (let i = 0; i < n; i++) v ^= 1n << BigInt(i * 3);
  return v.toString(16).padStart(16, '0');
}
const FP: PhotoFingerprints = { full: '824de300bf78d736', centre: 'a02dbd465d03a71f', mirrored: 'd718b655fb4d0261' };
const row = (f: PhotoFingerprints) => ({ fp_full: f.full, fp_centre: f.centre, fp_mirrored: f.mirrored });

function imageResult(over: Partial<VerificationResult> = {}, forensics: any = {}): VerificationResult {
  return {
    id: 'x', timestamp: new Date().toISOString(), inputType: 'image', inputContent: '[Uploaded image]', language: 'en',
    verdict: 'LIKELY FALSE', confidence: 'HIGH', claim: 'Flood photo from yesterday', extractedClaims: [], summary: '',
    supporting_evidence: [], context: [], ai_explanation: '', limitations: [], sources: [],
    contradicting_evidence: [{ id: 'c1', title: 'BOOM', publisher: 'BOOM', url: 'https://www.boomlive.in/x', finding: 'Old photo', stance: 'CONTRADICTING', factChecker: 'BOOM' } as any],
    source_assessment: { publisher: '', quality: 'UNKNOWN', reason: '' },
    media_forensics: { mediaType: 'image', assessment: 'Likely Authentic', confidence: 'MEDIUM', manipulationIndicators: [], limitations: [], fingerprints: FP, ...forensics },
    ...over,
  } as VerificationResult;
}

describe('fingerprint comparison', () => {
  test('distance counts differing bits; malformed fingerprints never match', () => {
    assert.equal(pm.hammingDistance(FP.full, FP.full), 0);
    assert.equal(pm.hammingDistance(FP.full, flip(FP.full, 5)), 5);
    assert.equal(pm.hammingDistance('0000000000000000', 'ffffffffffffffff'), 64);
    assert.equal(pm.hammingDistance('xyz', FP.full), 64);
  });

  test('a copy is recognised as the same picture, a crop or a mirror image', () => {
    assert.deepEqual(pm.comparePhotos(FP, row(FP)), { distance: 0, how: 'same' });
    // The new picture is the old one's centre (its edges were cropped off)
    const cropped = { full: FP.centre, centre: flip(FP.centre, 20), mirrored: flip(FP.mirrored, 20) };
    assert.equal(pm.comparePhotos(cropped, row(FP)).how, 'cropped');
    const mirrored = { full: FP.mirrored, centre: flip(FP.centre, 25), mirrored: FP.full };
    assert.deepEqual(pm.comparePhotos(mirrored, { fp_full: FP.full, fp_centre: flip(FP.centre, 30), fp_mirrored: FP.mirrored }), { distance: 0, how: 'mirrored' });
  });
});

describe('what is remembered', () => {
  test('flagged photos with MEDIUM+ confidence are remembered, with the fact-checker behind the verdict', () => {
    const rec = pm.photoRecordFromResult(imageResult())!;
    assert.equal(rec.verdict, 'LIKELY FALSE');
    assert.deepEqual(rec.source, { name: 'BOOM', url: 'https://www.boomlive.in/x' });
    // The picture itself judged AI-generated, whatever the claim's verdict
    const ai = pm.photoRecordFromResult(imageResult({ verdict: 'UNVERIFIED', confidence: 'LOW' }, { assessment: 'Synthetic / AI-Generated', confidence: 'HIGH' }))!;
    assert.equal(ai.verdict, 'MANIPULATED MEDIA');
    assert.equal(ai.assessment, 'Synthetic / AI-Generated');
  });

  test('not remembered: true or low-confidence results, reused results, screenshots, videos, unchecked images', () => {
    assert.equal(pm.photoRecordFromResult(imageResult({ verdict: 'LIKELY TRUE' })), null);
    assert.equal(pm.photoRecordFromResult(imageResult({ confidence: 'LOW' })), null);
    assert.equal(pm.photoRecordFromResult(imageResult({ cachedFrom: new Date().toISOString() })), null);
    assert.equal(pm.photoRecordFromResult(imageResult({ analysisPerformed: false })), null);
    assert.equal(pm.photoRecordFromResult(imageResult({ inputType: 'video' })), null);
    const screenshot = imageResult({ imageText: { hasText: true, kind: 'chat_screenshot', text: 'x', otherClaims: [], checkable: true } });
    assert.equal(pm.photoRecordFromResult(screenshot), null);
  });
});

describe('memory', () => {
  beforeEach(() => {
    delete process.env.PHOTO_MEMORY_DAYS;
    delete process.env.PHOTO_MATCH_DISTANCE;
    pm.resetPhotoMemoryCache();
  });

  test('a remembered photo is found within the match distance, and not beyond it', async () => {
    const fp = { full: 'f0f0f0f00f0f0f0f', centre: '1234567890abcdef', mirrored: '0f0f0f0ff0f0f0f0' };
    await pm.rememberPhoto(pm.photoRecordFromResult(imageResult({ claim: 'Bridge collapse photo' }, { fingerprints: fp })));
    const near = await pm.findSimilarPhoto({ ...fp, full: flip(fp.full, 8) });
    assert.equal(near?.row.claim, 'Bridge collapse photo');
    assert.equal(near?.distance, 8);
    assert.equal(await pm.findSimilarPhoto({ full: flip(fp.full, 14), centre: flip(fp.centre, 30), mirrored: flip(fp.mirrored, 30) }), null);
    const match = await pm.photoMatchFrom(near!);
    assert.equal(match.timesSeen, 1);
    assert.equal(match.verdict, 'LIKELY FALSE');
  });

  test('PHOTO_MEMORY_DAYS=0 turns photo memory off', async () => {
    process.env.PHOTO_MEMORY_DAYS = '0';
    assert.equal(await pm.findSimilarPhoto(FP), null);
  });
});

describe('recycled photos in real checks', () => {
  let aiCalls = 0;
  beforeEach(async () => {
    aiCalls = 0;
    process.env.GEMINI_API_KEY = 'test-key';
    delete process.env.PHOTO_MEMORY_DAYS;
    pm.resetPhotoMemoryCache();
    resetGeminiModelPauses();
    await clearResultCache();
    setGeminiClientForTesting({
      models: {
        generateContent: async () => {
          aiCalls++;
          return {
            text: JSON.stringify({
              // reviewAndReadImage asks for {forensics, reading}; the verdict call reads the top-level fields
              forensics: { assessment: 'Likely Authentic', confidence: 'MEDIUM', aiGeneratedProbability: 5, indicators: [], contextNote: 'n' },
              reading: { hasText: false, kind: 'photo_no_text', text: '', checkable: false },
              verdict: 'LIKELY FALSE',
              confidence: 'HIGH',
              claim: 'This photo shows yesterday\'s flood in Patna',
              summary: 'The photo is from 2019.',
              contradicting_evidence: [{ title: 'BOOM', publisher: 'BOOM', url: 'https://www.boomlive.in/old-flood', finding: 'From 2019', stance: 'CONTRADICTING' }],
            }),
            candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/B', title: 'boomlive.in' } }] } }],
          };
        },
      },
    } as any);
  });

  test('the Python worker fingerprints photos consistently, and skips pictures too plain to fingerprint', async (t) => {
    const a = await runForensicWorker({ buffer: PHOTO('original'), mimeType: 'image/jpeg' }, 'image');
    if (!a) return t.skip('Python worker unavailable');
    for (const k of ['full', 'centre', 'mirrored']) assert.match(a.fingerprints[k], /^[0-9a-f]{16}$/);
    const b = await runForensicWorker({ buffer: PHOTO('original'), mimeType: 'image/jpeg' }, 'image');
    assert.deepEqual(a.fingerprints, b.fingerprints);
    // A smooth gradient has almost no structure: its hash would flip on tiny changes, so none is made
    const plain = await runForensicWorker({ buffer: GRADIENT, mimeType: 'image/jpeg' }, 'image');
    assert.equal(plain.fingerprints, undefined);
  });

  test('a debunked photo is recognised when it comes back resized, recompressed or mirrored with a new caption', async (t) => {
    const first = (await runVerification(dataUrl(PHOTO('original')), 'image', 'en', 'Flood in Patna yesterday')).result;
    if (!first.media_forensics?.fingerprints) return t.skip('Python worker unavailable');
    assert.equal(first.photoMatch, undefined);
    assert.equal(first.verdict, 'LIKELY FALSE');

    // Half size at JPEG quality 40 (different bytes, so no cache hit): the same picture
    const resized = (await runVerification(dataUrl(PHOTO('resized')), 'image', 'en', 'Cyclone damage in Odisha today')).result;
    assert.equal(resized.cachedFrom, undefined);
    assert.equal(resized.photoMatch?.how, 'same');
    assert.ok(resized.photoMatch!.distance <= 2, `distance ${resized.photoMatch!.distance}`);
    assert.equal(resized.photoMatch?.claim, "This photo shows yesterday's flood in Patna");
    assert.equal(resized.photoMatch?.source?.name, 'BOOM');

    const mirrored = (await runVerification(dataUrl(PHOTO('mirrored')), 'image', 'en', 'Landslide in Kerala')).result;
    assert.equal(mirrored.photoMatch?.how, 'mirrored');
    const cropped = (await runVerification(dataUrl(PHOTO('cropped')), 'image', 'en', 'Village after the storm')).result;
    assert.ok(cropped.photoMatch, 'an 8% crop still matches');

    // A different picture does not match
    const other = (await runVerification(dataUrl(PHOTO('different')), 'image', 'en', 'Something else')).result;
    assert.equal(other.photoMatch, undefined);
    assert.ok(aiCalls > 0);
  });
});
