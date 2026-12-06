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
