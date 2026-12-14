import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-voice-'));
process.env.TRUTHCHECK_DB_PATH = path.join(tmpDir, 'test.db');
for (const k of ['GEMINI_API_KEY', 'GOOGLE_FACTCHECK_KEY', 'TAVILY_API_KEY', 'BRAVE_SEARCH_API_KEY', 'BACKUP_AI_API_KEY']) delete process.env[k];
process.env.GEMINI_SEARCH_GROUNDING = 'off';

const { loadMedia } = await import('../mediaUtils');
const { geminiAudioType, normalizeVoiceTranscript, setGeminiClientForTesting, resetGeminiModelPauses } = await import('../geminiService');
const { runVerification } = await import('../verification');
const { rememberRumour } = await import('../rumourMemory');
const { clearResultCache } = await import('../resultCache');
const { setBackupTransportForTesting, setTranscribeTransportForTesting, resetBackupAi } = await import('../backupAi');

const dataUrl = (bytes: Buffer, mime: string) => `data:${mime};base64,${bytes.toString('base64')}`;
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(400, 1)]);

let calls: Array<{ text: string; mimes: string[] }> = [];
let transcription: any;
let verdict: any;
let failAll = false;

/** Fake Gemini: the call with audio returns the transcription, the text-only call returns the verdict. */
function fakeGemini() {
  return {
    models: {
      generateContent: async (req: any) => {
        const parts = req.contents[0].parts;
        const mimes = parts.filter((p: any) => p.inlineData).map((p: any) => p.inlineData.mimeType);
        calls.push({ text: parts.find((p: any) => p.text)?.text || '', mimes });
        if (failAll) throw Object.assign(new Error('quota exceeded'), { status: 429 });
        return { text: JSON.stringify(mimes.length ? transcription : verdict), candidates: verdictGrounding() };
      },
    },
  } as any;
}
const verdictGrounding = () => [
  {
    groundingMetadata: {
      groundingChunks: [
        { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/B', title: 'boomlive.in' } },
        { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/W', title: 'who.int' } },
      ],
    },
  },
];

beforeEach(async () => {
  calls = [];
  failAll = false;
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.BACKUP_AI_API_KEY;
  setBackupTransportForTesting(null);
  setTranscribeTransportForTesting(null);
  resetBackupAi();
  transcription = {
    hasSpeech: true,
    transcript: 'Doctors say drinking hot water every 15 minutes kills the coronavirus. Forward to all your family groups!',
    language: 'English',
    mainClaim: 'Drinking hot water every 15 minutes kills the coronavirus',
    otherClaims: [],
    attributedSource: 'doctors',
    searchQuery: 'hot water every 15 minutes kills coronavirus fact check',
    checkable: true,
    durationSeconds: 21,
  };
  verdict = {
    verdict: 'LIKELY FALSE',
    confidence: 'HIGH',
    claim: 'Drinking hot water every 15 minutes kills the coronavirus',
    summary: 'BOOM and the WHO found no evidence that hot water kills the virus.',
    contradicting_evidence: [
      { title: 'BOOM', publisher: 'BOOM', url: 'https://www.boomlive.in/hot-water', finding: 'False', stance: 'CONTRADICTING' },
      { title: 'WHO', publisher: 'WHO', url: 'https://www.who.int/myths', finding: 'Myth', stance: 'CONTRADICTING' },
    ],
  };
  setGeminiClientForTesting(fakeGemini());
  resetGeminiModelPauses();
  await clearResultCache();
});

describe('audio formats', () => {
  test('voice note formats are recognised from their bytes', async () => {
    const cases: Array<[Buffer, string, string]> = [
      [OGG, 'application/octet-stream', 'audio/ogg'],
      [Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20)]), 'application/octet-stream', 'audio/mpeg'],
      [Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(8)]), '', 'audio/wav'],
      [Buffer.concat([Buffer.alloc(4), Buffer.from('ftypM4A '), Buffer.alloc(8)]), '', 'audio/mp4'],
      [Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)]), 'audio/mp4', 'audio/mp4'],
      [Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)]), 'video/mp4', 'video/mp4'],
      [Buffer.concat([Buffer.from('#!AMR\n'), Buffer.alloc(8)]), '', 'audio/amr'],
      [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'audio/ogg', 'image/jpeg'],
    ];
    for (const [bytes, declared, want] of cases) {
      const media = await loadMedia(dataUrl(bytes, declared || 'application/octet-stream'));
      assert.equal(media?.mimeType, want, `${bytes.subarray(0, 12).toString('latin1')} → ${want}`);
    }
  });

  test('only formats Gemini can hear are sent to it', () => {
    assert.equal(geminiAudioType('audio/ogg'), 'audio/ogg');
    assert.equal(geminiAudioType('audio/mpeg'), 'audio/mp3');
    assert.equal(geminiAudioType('audio/x-m4a'), 'audio/mp4');
    assert.equal(geminiAudioType('audio/amr'), null);
    assert.equal(geminiAudioType('image/jpeg'), null);
  });

  test('a transcript without a stated claim is not checkable; no speech means nothing to check', () => {
    assert.equal(normalizeVoiceTranscript({ hasSpeech: true, transcript: 'Good morning everyone', checkable: true })!.checkable, false);
    assert.equal(normalizeVoiceTranscript({ hasSpeech: true, transcript: '', checkable: true, mainClaim: 'x' })!.hasSpeech, false);
    const t = normalizeVoiceTranscript({ hasSpeech: true, transcript: '  a   b  ', checkable: true, mainClaim: 'a b', durationSeconds: 12.6 })!;
    assert.equal(t.transcript, 'a b');
    assert.equal(t.durationSeconds, 13);
  });
});

describe('voice note checks', () => {
  test('the audio is transcribed once, then its claim is fact-checked from the transcript', async () => {
    const { result, cached } = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.equal(cached, false);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].mimes, ['audio/ogg']);
    assert.deepEqual(calls[1].mimes, [], 'the verdict call gets the transcript, not the audio');
    assert.match(calls[1].text, /TRANSCRIPT OF THE VOICE NOTE/);
    assert.match(calls[1].text, /coming from: doctors/);
    assert.equal(result.inputType, 'audio');
    assert.equal(result.inputContent, '[Uploaded voice note]');
    assert.equal(result.verdict, 'LIKELY FALSE');
    assert.equal(result.voiceText?.mainClaim, 'Drinking hot water every 15 minutes kills the coronavirus');
    assert.ok(result.limitations.some((l) => /AI-cloned was not checked/.test(l)));
    // Red flags come from what was said
    const kinds = (result.redFlags || []).map((f) => f.kind);
    assert.ok(kinds.includes('chain_forward') && kinds.includes('vague_authority'), kinds.join(','));
    assert.ok(!JSON.stringify(result).includes(OGG.toString('base64')), 'the audio is never stored in the result');
  });

  test('the same file again is served from the cache without calling the AI', async () => {
    await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    const n = calls.length;
    const again = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.equal(again.cached, true);
    assert.equal(calls.length, n);
    assert.equal(again.result.voiceText?.hasSpeech, true);
  });

  test('a voice note repeating a remembered debunk is answered from rumour memory', async () => {
    const { result: typed } = await runVerification(
      'Doctors say drinking hot water every 15 minutes kills the coronavirus. Forward to all your family groups!',
      'text',
      'en'
    );
    assert.equal(typed.verdict, 'LIKELY FALSE');
    await rememberRumour(typed, typed.inputContent); // already remembered by the check; this is a no-op
    calls = [];
    const OTHER = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(500, 2)]);
    const { result } = await runVerification(dataUrl(OTHER, 'audio/ogg'), 'audio', 'en');
    assert.equal(calls.length, 1, 'only the transcription; the verdict comes from memory');
    assert.equal(result.rumourMatch?.reused, true);
    assert.equal(result.inputType, 'audio');
    assert.equal(result.voiceText?.transcript, transcription.transcript);
  });

  test('a later typed message never shows the voice transcript of a remembered voice note', async () => {
    await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    const { result } = await runVerification(transcription.transcript, 'text', 'en');
    assert.equal(result.rumourMatch?.reused, true);
    assert.equal(result.voiceText, undefined);
  });

  test('no speech or no claim: explained, not saved as a check', async () => {
    transcription = { hasSpeech: false, transcript: '', checkable: false };
    const silent = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.equal(silent.result.analysisPerformed, false);
    assert.match(silent.result.summary, /No clear speech/);
    assert.equal(calls.length, 1, 'no fact-check when nothing was said');

    calls = [];
    await clearResultCache();
    transcription = { hasSpeech: true, transcript: 'Happy Diwali to all of you and your families', checkable: false };
    const greeting = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.match(greeting.result.summary, /no clear factual claim/);
    assert.equal(greeting.result.voiceText?.transcript, 'Happy Diwali to all of you and your families');
  });

  test('formats Gemini cannot hear, and files that are not audio, are refused without an AI call', async () => {
    const amr = await runVerification(dataUrl(Buffer.concat([Buffer.from('#!AMR\n'), Buffer.alloc(50)]), 'audio/amr'), 'audio', 'en');
    assert.match(amr.result.summary, /cannot be transcribed/);
    const jpeg = await runVerification(dataUrl(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]), 'image/jpeg'), 'audio', 'en');
    assert.match(jpeg.result.summary, /could not be read as audio/);
    assert.equal(calls.length, 0);
    assert.equal(amr.result.analysisPerformed, false);
  });

  test('when nothing can transcribe the audio, the result says "Not checked" and no verdict is asked for', async () => {
    failAll = true;
    const { result } = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.equal(result.analysisPerformed, false);
    assert.equal(result.verdict, 'UNVERIFIED');
    assert.match(result.summary, /^Not checked: the voice note could not be transcribed/);
    assert.ok(calls.every((c) => c.mimes.length > 0), 'no text-only verdict call on an empty transcript');
  });

  test('with a speech-to-text model configured, it writes the transcript first; the backup AI judges when Gemini is down', async () => {
    failAll = true;
    process.env.BACKUP_AI_API_KEY = 'gsk_test';
    // A rumour no earlier test remembered, so the verdict really is asked for
    transcription = {
      ...transcription,
      transcript: 'My uncle in the bank says all accounts without PAN will be frozen from Monday. Share quickly!',
      mainClaim: 'Bank accounts without PAN will be frozen from Monday',
      attributedSource: 'my uncle in the bank',
    };
    const uploads: Array<{ url: string; model: unknown; file: unknown }> = [];
    setTranscribeTransportForTesting(async (url, init) => {
      uploads.push({ url, model: init.form.get('model'), file: (init.form.get('file') as File)?.name });
      return { status: 200, text: JSON.stringify({ text: transcription.transcript, language: 'english', duration: 20.7 }) };
    });
    const asked: string[] = [];
    setBackupTransportForTesting(async (_url, init) => {
      const prompt = JSON.parse(init.body).messages[1].content as string;
      asked.push(prompt);
      const answer = /transcript of a voice note/i.test(prompt) ? { ...transcription } : verdict;
      return { status: 200, text: JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }) };
    });
    const { result } = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en');
    assert.equal(uploads.length, 1);
    assert.equal(calls.filter((c) => c.mimes.length).length, 0, 'Gemini is not asked to listen');
    assert.match(uploads[0].url, /\/audio\/transcriptions$/);
    assert.equal(uploads[0].model, 'whisper-large-v3-turbo');
    assert.equal(uploads[0].file, 'voice-note.ogg');
    assert.equal(asked.length, 2, 'one call picks out the claim, one judges it');
    assert.equal(result.voiceText?.transcript, transcription.transcript);
    assert.equal(result.voiceText?.durationSeconds, 21);
    assert.match(result.voiceText?.model || '', /^whisper-large-v3-turbo \+ .*backup AI/);
    assert.match(result.modelVersion, /backup AI/);
    assert.notEqual(result.analysisPerformed, false);
  });

  test('when the speech-to-text model fails, Gemini listens to the audio instead', async () => {
    process.env.BACKUP_AI_API_KEY = 'gsk_test';
    let tried = 0;
    setTranscribeTransportForTesting(async () => {
      tried++;
      return { status: 500, text: 'server error' };
    });
    const { result } = await runVerification(dataUrl(OGG, 'audio/ogg'), 'audio', 'en', undefined, { fresh: true });
    assert.equal(tried, 1);
    assert.deepEqual(calls[0].mimes, ['audio/ogg']);
    assert.equal(result.voiceText?.transcript, transcription.transcript);
  });
});
