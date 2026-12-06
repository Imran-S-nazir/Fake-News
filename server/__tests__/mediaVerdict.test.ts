import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TRUTHCHECK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-mediaverdict-')), 'test.db');
const { applyMediaVerdict } = await import('../routes/api');

const notChecked = () =>
  ({
    inputType: 'image',
    verdict: 'UNVERIFIED',
    confidence: 'LOW',
    summary: 'Not checked: the AI verification engine did not respond in time, so no analysis was performed.',
    limitations: ['AI analysis timed out.'],
    analysisPerformed: false,
  }) as any;

const aiImage = {
  mediaType: 'image',
  assessment: 'Synthetic / AI-Generated',
  confidence: 'HIGH',
  imagePipeline: { verdict: 'likely_ai_generated', verdictLabel: 'Likely AI-generated', confidence: 85 },
} as any;

test('bug repro: media flagged while the AI timed out -> explanation matches the MANIPULATED MEDIA verdict', () => {
  const r = applyMediaVerdict(notChecked(), aiImage);
  assert.equal(r.verdict, 'MANIPULATED MEDIA');
  assert.equal(r.confidence, 'HIGH');
  assert.doesNotMatch(r.summary, /^Not checked/);
  assert.match(r.summary, /likely AI-generated \(combined image checks: Likely AI-generated, 85% confidence\)/);
  assert.match(r.summary, /did not run .* media checks only/);
  assert.match(r.limitations[0], /set to MANIPULATED MEDIA by the image\/video forensic checks/);
  assert.equal(r.media_forensics, aiImage);
});

test('when the claim analysis did run, its summary is kept after the media finding', () => {
  const r = applyMediaVerdict({ ...notChecked(), verdict: 'LIKELY FALSE', confidence: 'MEDIUM', summary: 'NASA never took this photo.', analysisPerformed: undefined }, aiImage);
  assert.equal(r.verdict, 'MANIPULATED MEDIA');
  assert.match(r.summary, /Claim analysis: NASA never took this photo\.$/);
});

test('clean or low-confidence media leaves the verdict and text unchanged', () => {
  for (const f of [{ assessment: 'Likely Authentic', confidence: 'MEDIUM' }, { assessment: 'Synthetic / AI-Generated', confidence: 'LOW' }]) {
    const before = notChecked();
    const r = applyMediaVerdict(before, f as any);
    assert.deepEqual([r.verdict, r.confidence, r.summary], ['UNVERIFIED', 'LOW', notChecked().summary]);
    assert.equal(r.media_forensics, f);
  }
});

// ---------- Screenshots / text images ----------
const { normalizeImageText, isTextImage } = await import('../geminiService');

const reading = (over: any = {}) =>
  normalizeImageText({
    hasText: true,
    kind: 'news_screenshot',
    text: 'BREAKING: NASA confirms 15 days of darkness',
    mainClaim: 'NASA confirmed 15 days of darkness in November 2026.',
    searchQuery: 'NASA 15 days darkness hoax',
    attributedSource: 'WORLD NEWS 24',
    checkable: true,
    ...over,
  })!;

test('reading normalisation: unknown kinds, empty claims, long text and extra claims are tidied', () => {
  const r = normalizeImageText({ hasText: true, kind: 'banana', text: 'x'.repeat(5000), mainClaim: '  ', otherClaims: ['a', '', 'b', 'c', 'd', 'e'], checkable: true })!;
  assert.equal(r.kind, 'other');
  assert.equal(r.text.length, 3000);
  assert.equal(r.checkable, false, 'no claim -> nothing to check');
  assert.deepEqual(r.otherClaims, ['a', 'b', 'c', 'd']);
  assert.equal(normalizeImageText(null), null);
  assert.equal(normalizeImageText({ hasText: true, kind: 'meme', text: '', checkable: false })!.hasText, false);
});

test('text images vs photos', () => {
  assert.equal(isTextImage(reading()), true);
  assert.equal(isTextImage(reading({ kind: 'chat_screenshot' })), true);
  assert.equal(isTextImage(reading({ kind: 'photo_with_caption' })), false);
  assert.equal(isTextImage(reading({ kind: 'photo_no_text', hasText: false, text: '' })), false);
  assert.equal(isTextImage(undefined), false);
});

test('bug repro: a fake news graphic is not presented as "Likely real"; the claim verdict stays', () => {
  const realPicture = {
    mediaType: 'image', assessment: 'Likely Authentic', confidence: 'MEDIUM',
    imagePipeline: { verdict: 'likely_real', verdictLabel: 'Likely real', confidence: 75, reasons: ['classifier 0%'] },
  } as any;
  const r = applyMediaVerdict({ ...notChecked(), analysisPerformed: undefined, verdict: 'LIKELY FALSE', confidence: 'HIGH', summary: 'Hoax.', imageText: reading() }, realPicture);
  assert.deepEqual([r.verdict, r.confidence], ['LIKELY FALSE', 'HIGH']);
  assert.equal(r.media_forensics!.imagePipeline!.verdictLabel, 'No sign of AI generation');
  assert.match(r.media_forensics!.imagePipeline!.reasons[0], /mostly text.*not whether its text is true/);
  assert.match(r.limitations[0], /verdict is about its text/);
});

test('a detector flag on a screenshot adds a note but does not replace the fact-check of its text', () => {
  const r = applyMediaVerdict({ ...notChecked(), analysisPerformed: undefined, verdict: 'LIKELY TRUE', confidence: 'HIGH', summary: 'Accurate.', imageText: reading({ kind: 'quote_card' }) }, aiImage);
  assert.equal(r.verdict, 'LIKELY TRUE');
  assert.match(r.summary, /^Accurate\. The image checks also found the picture is likely AI-generated/);
});

test('ordinary photos keep the MANIPULATED MEDIA override', () => {
  const r = applyMediaVerdict({ ...notChecked(), analysisPerformed: undefined, verdict: 'LIKELY TRUE', summary: 's', imageText: reading({ kind: 'photo_with_caption' }) }, aiImage);
  assert.equal(r.verdict, 'MANIPULATED MEDIA');
});
