import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildForensicsShareModel,
  buildForensicsShareText,
  buildShareCardModel,
  buildShareText,
  firstSentences,
  pickShareSources,
  truncate,
  wrapText,
} from '../../src/utils/shareCard';

const ev = (publisher: string, url: string, sourceTier: string, stance = 'CONTRADICTING') =>
  ({ id: url, title: publisher, publisher, url, finding: '', stance, sourceTier, credibilityScore: 80 }) as any;

const base = (over: Record<string, any> = {}) =>
  ({
    id: 'abc123',
    timestamp: '2026-12-01T10:00:00.000Z',
    inputType: 'text',
    inputContent: 'Forwarded: all banks closed for 10 days from Monday!',
    language: 'en',
    verdict: 'LIKELY FALSE',
    confidence: 'HIGH',
    claim: 'All banks will be closed for 10 days from Monday.',
    extractedClaims: [],
    summary:
      'The RBI holiday list shows no such closure. PIB Fact Check called the message fake on 30 November. Banks remain open on working days.',
    supporting_evidence: [],
    contradicting_evidence: [
      ev('Some Blog', 'https://blog.example.com/a', 'TIER_4_UNVERIFIED'),
      ev('PIB Fact Check', 'https://pib.gov.in/fc/1', 'TIER_2_REPUTABLE_FACTCHECK'),
      ev('Reserve Bank of India', 'https://www.rbi.org.in/holidays', 'TIER_1_PRIMARY'),
    ],
    context: [],
    source_assessment: { publisher: '', quality: 'UNKNOWN', reason: '' },
    ai_explanation: '',
    limitations: [],
    sources: [{ title: 'PIB', publisher: 'PIB', url: 'https://pib.gov.in/other', type: 'web' }],
    modelVersion: 'test',
    safetyDisclaimer: '',
    ...over,
  }) as any;

test('sources: strongest tier first, one per domain, www stripped, capped at 3', () => {
  const s = pickShareSources(base());
  assert.deepEqual(
    s.map((x) => x.domain),
    ['rbi.org.in', 'pib.gov.in', 'blog.example.com'],
  );
});

test('sources: supporting evidence leads for a LIKELY TRUE verdict', () => {
  const r = base({
    verdict: 'LIKELY TRUE',
    supporting_evidence: [ev('Reuters', 'https://reuters.com/x', 'TIER_3_SECONDARY', 'SUPPORTING')],
  });
  assert.equal(pickShareSources(r)[0].domain, 'reuters.com');
});

test('sources: non-http URLs (data:, javascript:) are never included', () => {
  const r = base({
    contradicting_evidence: [ev('X', 'javascript:alert(1)', 'TIER_1_PRIMARY'), ev('Y', 'data:text/html,hi', 'TIER_1_PRIMARY')],
    sources: [],
  });
  assert.deepEqual(pickShareSources(r), []);
});

test('share text: verdict, claim, reason, links and caveat, WhatsApp markup intact', () => {
  const t = buildShareText(base());
  assert.match(t, /^❌ \*LIKELY FALSE\* \(high confidence\)/);
  assert.match(t, /\*Claim:\* "All banks will be closed for 10 days from Monday\."/);
  assert.match(t, /https:\/\/www\.rbi\.org\.in\/holidays/);
  assert.match(t, /_AI-assisted check, not an official ruling\. Read the sources before forwarding\._/);
  assert.match(t, /Checked with TruthCheck on 1 Dec 2026/);
});

test('share text: never contains the submitted content or a data URL', () => {
  const img = base({
    inputType: 'image',
    inputContent: 'data:image/png;base64,AAAA',
    claim: 'Photo shows the flooded airport',
  });
  const t = buildShareText(img);
  assert.ok(!t.includes('data:image'));
  assert.ok(!buildShareText(base()).includes('Forwarded:'));
});

test('share text: markup characters in the claim are removed so bold does not break', () => {
  const t = buildShareText(base({ claim: 'Free *money* for _everyone_' }));
  assert.match(t, /"Free money for everyone"/);
});

test('UNVERIFIED: no confidence label and a do-not-forward caveat', () => {
  const r = base({ verdict: 'UNVERIFIED', confidence: 'LOW', contradicting_evidence: [], sources: [] });
  const t = buildShareText(r);
  assert.match(t, /^❓ \*UNVERIFIED\*\n/);
  assert.ok(!t.includes('confidence'));
  assert.match(t, /Please do not forward this as fact/);
  assert.ok(!t.includes('*Sources:*'));
});

test('LOW confidence gets a stronger caveat', () => {
  assert.match(buildShareCardModel(base({ confidence: 'LOW' })).caveat, /Low-confidence/);
});

test('model: image thumbnail only for inline image data; remote URLs and videos are not drawn', () => {
  assert.equal(buildShareCardModel(base({ inputType: 'image', inputContent: 'data:image/jpeg;base64,/9j/' })).imageDataUrl, 'data:image/jpeg;base64,/9j/');
  assert.equal(buildShareCardModel(base({ inputType: 'image', inputContent: 'https://x.com/a.jpg' })).imageDataUrl, undefined);
  assert.equal(buildShareCardModel(base({ inputType: 'video', inputContent: 'data:video/mp4;base64,AA' })).imageDataUrl, undefined);
  assert.equal(buildShareCardModel(base({ inputType: 'image', inputContent: 'data:image/svg+xml;base64,AA' })).imageDataUrl, undefined);
});

test('model: screenshots are labelled as image text; cached results show the original check date', () => {
  const m = buildShareCardModel(
    base({ inputType: 'image', imageText: { hasText: true, checkable: true, kind: 'social_post', text: 'x', otherClaims: [] }, cachedFrom: '2026-11-20T00:00:00Z' }),
  );
  assert.equal(m.subjectLabel, 'Claim · Screenshot / image text');
  assert.equal(m.checkedAt, '2026-11-20T00:00:00Z');
});

test('model: unknown verdict falls back to the UNVERIFIED theme', () => {
  assert.equal(buildShareCardModel(base({ verdict: 'WEIRD' })).theme.emoji, '❓');
});

test('truncate / firstSentences keep words and sentences whole', () => {
  assert.equal(truncate('one two three four five', 14), 'one two three…');
  assert.equal(firstSentences('First one. Second one. Third one.', 25), 'First one. Second one.');
  assert.equal(firstSentences('यह खबर झूठी है। बैंक खुले रहेंगे।', 18), 'यह खबर झूठी है।');
  assert.ok(firstSentences('a'.repeat(500), 100).endsWith('…'));
});

test('wrapText: wraps by width, splits overlong words, ellipsis on the last kept line', () => {
  const measure = (s: string) => s.length; // 1 unit per character
  assert.deepEqual(wrapText('aaa bbb ccc', 7, measure), ['aaa bbb', 'ccc']);
  assert.deepEqual(wrapText('abcdefghij', 4, measure), ['abcd', 'efgh', 'ij']);
  const lines = wrapText('one two three four five six', 9, measure, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
  assert.ok(lines.every((l) => l.length <= 9));
});

// ---------------------------------------------------------------- media forensics

const sig = (label: string, finding: string, summary: string, status = 'ran') => ({ id: 'x', label, status, finding, strength: 'strong', summary }) as any;

const aiReport = (over: Record<string, any> = {}) =>
  ({
    mediaType: 'image',
    assessment: 'Synthetic / AI-Generated',
    confidence: 'HIGH',
    manipulationIndicators: ['Waxy skin texture'],
    limitations: [],
    imagePipeline: {
      verdict: 'likely_ai_generated',
      verdictLabel: 'Likely AI-generated',
      confidence: 88,
      reasons: ['AI classifier scored 94% AI-generated', 'No camera metadata'],
      signals: [
        sig('Metadata', 'neutral', 'No EXIF data in the file.'),
        sig('AI-generation classifier', 'ai_generated', '94% likely AI-generated (Sightengine).'),
        sig('Content credentials (C2PA)', 'neutral', 'Not configured', 'unavailable'),
      ],
      thresholds: {},
    },
    ...over,
  }) as any;

test('forensics card: headline matches the page assessment; strongest signal first; signals that did not run are left out', () => {
  const m = buildForensicsShareModel(aiReport(), 'data:image/png;base64,AAAA');
  assert.equal(m.headline, 'SYNTHETIC / AI-GENERATED');
  assert.equal(m.confidence, 'HIGH');
  assert.equal(m.claim, undefined);
  assert.equal(m.subjectLabel, 'Checked image');
  assert.equal(m.imageDataUrl, 'data:image/png;base64,AAAA');
  assert.deepEqual(m.items.map((i) => i.primary), ['AI-generation classifier', 'Metadata']);
  assert.equal(m.reason, 'AI classifier scored 94% AI-generated. No camera metadata.');
});

test('forensics card: remote URLs and videos are not drawn', () => {
  assert.equal(buildForensicsShareModel(aiReport(), 'https://example.com/a.jpg').imageDataUrl, undefined);
  assert.equal(buildForensicsShareModel(aiReport({ mediaType: 'video' }), 'data:image/png;base64,AA').imageDataUrl, undefined);
  assert.equal(buildForensicsShareModel(aiReport({ mediaType: 'video' })).subjectLabel, 'Checked video');
});

test('forensics card: Likely Authentic warns that real media can carry a false caption', () => {
  const m = buildForensicsShareModel(aiReport({ assessment: 'Likely Authentic', confidence: 'MEDIUM' }));
  assert.match(m.caveat, /false caption or an old date/);
  assert.equal(m.theme.color, '#15803D');
});

test('forensics card: Inconclusive has no confidence pill and a do-not-forward caveat', () => {
  const m = buildForensicsShareModel(aiReport({ assessment: 'Inconclusive', confidence: 'LOW' }));
  assert.equal(m.confidence, undefined);
  assert.match(m.caveat, /do not forward this as proof/);
});

test('forensics card: without the pipeline, visual indicators are listed and the context note is the reason', () => {
  const m = buildForensicsShareModel(aiReport({ imagePipeline: undefined, reverseContextNote: 'Appears to show a flooded street.' }));
  assert.deepEqual(m.items.map((i) => i.primary), ['Waxy skin texture']);
  assert.equal(m.reason, 'Appears to show a flooded street.');
});

test('forensics card: an earlier copy found online leads the list with its link', () => {
  const m = buildForensicsShareModel(
    aiReport({ originalSourceUrl: 'https://www.reuters.com/old-photo', originalEarliestDate: '2019-08-01' }),
  );
  assert.equal(m.items[0].primary, 'Earlier copy found (2019-08-01)');
  assert.equal(m.items[0].url, 'https://www.reuters.com/old-photo');
});

test('forensics text: WhatsApp-ready, no data URL, signal summaries included', () => {
  const t = buildForensicsShareText(aiReport(), 'data:image/png;base64,AAAA');
  assert.match(t, /^🤖 \*SYNTHETIC \/ AI-GENERATED\* \(high confidence\)/);
  assert.match(t, /\*What the checks found:\*\n• AI-generation classifier: 94% likely AI-generated \(Sightengine\)\./);
  assert.ok(!t.includes('data:image'));
  assert.ok(!t.includes('*Claim:*'));
});

test('forensics card: cached reports show the original check date', () => {
  assert.equal(buildForensicsShareModel(aiReport({ cachedFrom: '2026-11-02T00:00:00Z' })).checkedAt, '2026-11-02T00:00:00Z');
});

test('share text lists the warning signs found in the message (at most 4)', () => {
  const flags = ['False urgency', 'Pressure to forward', 'Vague authority', 'Free money', 'Shouting'].map((label, i) => ({ kind: `k${i}`, label, explanation: 'e', excerpts: ['x'] }));
  const t = buildShareText(base({ redFlags: flags } as any));
  assert.match(t, /🚩 \*Warning signs in the message:\* False urgency, Pressure to forward, Vague authority, Free money\n/);
  assert.doesNotMatch(t, /Shouting/);
  assert.doesNotMatch(buildShareText(base()), /Warning signs/);
});
