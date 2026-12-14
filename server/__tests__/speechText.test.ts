import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpeechText, SPEECH_LANG } from '../../src/utils/speechText';

const base = (over: any = {}): any => ({
  id: 'r1',
  language: 'en',
  verdict: 'LIKELY FALSE',
  confidence: 'HIGH',
  inputContent: 'RBI 350 note forward',
  claim: 'RBI is releasing a new Rs 350 note.',
  summary: 'Factly found that the RBI has not announced any Rs 350 note. See https://factly.in/x for details. The images are edited.',
  redFlags: [],
  ...over,
});

describe('listen to the verdict', () => {
  test('English: verdict and confidence first, then claim, summary and a closing reminder; links are not read', () => {
    const s = buildSpeechText(base());
    assert.equal(s.lang, 'en-IN');
    assert.equal(s.parts[0], 'TruthCheck verdict: Likely false, high confidence.');
    assert.equal(s.parts[1], 'The claim: RBI is releasing a new Rs 350 note.');
    assert.ok(s.parts.some((p) => p.startsWith('Factly found')));
    assert.ok(s.parts.every((p) => !/https?:/.test(p)), 'URLs are not read aloud');
    assert.equal(s.parts[s.parts.length - 1], 'Please read the sources before you share this message.');
  });

  test('Hindi results are read with a Hindi voice and Hindi phrases, including warning sign names', () => {
    const s = buildSpeechText(
      base({
        language: 'hi',
        summary: 'आरबीआई ने 350 रुपये का कोई नोट जारी नहीं किया है।',
        redFlags: [{ kind: 'urgency', label: 'झूठी जल्दबाज़ी', explanation: 'e', excerpts: ['x'] }],
      }),
    );
    assert.equal(s.lang, 'hi-IN');
    assert.equal(s.parts[0], 'ट्रुथचेक का नतीजा: शायद झूठ, भरोसा उच्च।');
    assert.ok(s.parts.includes('इस मैसेज में 1 चेतावनी संकेत: झूठी जल्दबाज़ी।'));
  });

  test('every supported language has a voice tag and translated verdict names', () => {
    for (const code of ['en', 'hi', 'hinglish', 'bn', 'ta', 'te', 'mr']) {
      assert.ok(SPEECH_LANG[code], code);
      for (const v of ['LIKELY TRUE', 'LIKELY FALSE', 'MISLEADING', 'PARTIALLY TRUE', 'UNVERIFIED', 'OPINION', 'SATIRE', 'MANIPULATED MEDIA']) {
        const head = buildSpeechText(base({ language: code, verdict: v })).parts[0];
        assert.ok(!head.includes(v), `${code}: "${v}" is translated (${head})`);
      }
    }
  });

  test('Tamil and other languages without translated warning labels hear the count, not English words', () => {
    const s = buildSpeechText(base({ language: 'ta', redFlags: [{ kind: 'urgency', label: 'False urgency', explanation: 'e', excerpts: ['x'] }] }));
    assert.equal(s.lang, 'ta-IN');
    assert.ok(s.parts.some((p) => p.includes('1 எச்சரிக்கை')));
    assert.ok(s.parts.every((p) => !p.includes('False urgency')));
  });

  test('answers from rumour memory say so; long summaries are shortened at a sentence end', () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i + 1} explains the finding.`).join(' ');
    const s = buildSpeechText(base({ summary: long, rumourMatch: { reused: true } }));
    assert.ok(s.parts.includes('This rumour was checked before, and that result is being shown.'));
    const spokenSummary = s.parts.filter((p) => p.startsWith('Sentence number')).join(' ');
    assert.ok(spokenSummary.length <= 600);
    assert.ok(spokenSummary.endsWith('.'));
  });

  test('unknown language falls back to English', () => {
    assert.equal(buildSpeechText(base({ language: 'xx' })).lang, 'en-IN');
  });
});
