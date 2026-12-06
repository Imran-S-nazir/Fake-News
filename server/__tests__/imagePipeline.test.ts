import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { ImageSignalResult } from '../../src/types';

const PIPELINE_ENV = [
  'SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY', 'HIVE_API_URL', 'AI_CLASSIFIER_PROVIDER',
  'GOOGLE_VISION_API_KEY', 'TRUFOR_DIR', 'TRUFOR_PYTHON', 'C2PA_TRUST_ANCHORS',
  'IMAGE_AI_FAKE_THRESHOLD', 'IMAGE_AI_SUSPICIOUS_THRESHOLD', 'IMAGE_MANIPULATION_THRESHOLD', 'IMAGE_MAX_CONFIDENCE',
];
for (const k of PIPELINE_ENV) delete process.env[k];

const { combineSignals } = await import('../imageSignals/combine');
const { imagePipelineConfig } = await import('../imageSignals/config');
const { signal, runSignal } = await import('../imageSignals/shared');
const { parseSightengine, parseHive, classifyAiGenerated } = await import('../imageSignals/aiClassifier');
const { checkMetadata, readImageDimensions, analyzeMetadata } = await import('../imageSignals/metadata');
const { parseWebDetection, reverseImageSearch } = await import('../imageSignals/reverseSearch');
const { interpretC2pa, checkC2pa } = await import('../imageSignals/c2pa');
const { interpretTrufor, detectManipulation } = await import('../imageSignals/manipulation');
const { collectImageSignals, buildImagePipelineReport } = await import('../imageSignals');

const FIXTURES = path.join(process.cwd(), 'server', '__tests__', 'fixtures', 'c2pa');
const realFetch = globalThis.fetch;

function hasPythonModule(mod: string): boolean {
  for (const bin of process.env.PYTHON_BIN ? [process.env.PYTHON_BIN] : ['python', 'python3', 'py']) {
    try {
      execFileSync(bin, ['-c', `import ${mod}`], { stdio: 'ignore' });
      return true;
    } catch {
      /* try next */
    }
  }
  return false;
}
const HAS_C2PA = hasPythonModule('c2pa');
const HAS_NUMPY_CV2 = hasPythonModule('numpy, cv2');

// ---------- helpers to build synthetic signal results and image files ----------

const s = (id: ImageSignalResult['id'], finding: ImageSignalResult['finding'], extra: Partial<ImageSignalResult> = {}) =>
  signal(id, { status: 'ran', finding, strength: 'moderate', summary: `${id} ${finding}`, ...extra });
const classifier = (score: number, fallback = false) =>
  s('ai_classifier', score >= 0.9 ? 'ai_generated' : score >= 0.5 ? 'suspicious' : 'supports_real', { score, details: { fallback } });

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]); // CRC is not checked by the parser
}
function makePng(width: number, height: number, text: Record<string, string> = {}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const chunks = [pngChunk('IHDR', ihdr)];
  for (const [k, v] of Object.entries(text)) chunks.push(pngChunk('tEXt', Buffer.from(`${k}\0${v}`, 'latin1')));
  chunks.push(pngChunk('IDAT', zlib.deflateSync(Buffer.alloc(16))), pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks]);
}
function makeJpeg(width: number, height: number, xmp?: string): Buffer {
  const seg = (marker: number, payload: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([head, payload]);
  };
  const parts = [Buffer.from([0xff, 0xd8])];
  if (xmp) parts.push(seg(0xe1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(xmp, 'utf8')])));
  const sof = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  parts.push(seg(0xc0, sof), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([0x00, 0xff, 0xd9]));
  return Buffer.concat(parts);
}

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of PIPELINE_ENV) delete process.env[k];
});

// ---------- verdict rules ----------

describe('combineSignals: verdict rules', () => {
  test('dedicated classifier >= 0.9 → likely AI-generated', () => {
    const r = combineSignals([classifier(0.97), s('metadata', 'neutral')], imagePipelineConfig());
    assert.equal(r.verdict, 'likely_ai_generated');
    assert.ok(r.confidence > 50 && r.confidence < 100);
  });

  test('classifier in the 0.5–0.9 band → suspicious', () => {
    assert.equal(combineSignals([classifier(0.7)], imagePipelineConfig()).verdict, 'suspicious');
  });

  test('low classifier score + clean TruFor → likely real', () => {
    const r = combineSignals([classifier(0.05), s('manipulation', 'supports_real', { score: 0.1 })], imagePipelineConfig());
    assert.equal(r.verdict, 'likely_real');
  });

  test('low classifier score but TruFor finds manipulation → suspicious', () => {
    const r = combineSignals([classifier(0.05), s('manipulation', 'manipulated', { score: 0.85, strength: 'strong' })], imagePipelineConfig());
    assert.equal(r.verdict, 'suspicious');
  });

  test('C2PA AI declaration wins over a low classifier score, with lowered confidence', () => {
    const agree = combineSignals([s('c2pa', 'ai_generated', { strength: 'strong' }), classifier(0.95)], imagePipelineConfig());
    const disagree = combineSignals([s('c2pa', 'ai_generated', { strength: 'strong' }), classifier(0.05)], imagePipelineConfig());
    assert.equal(disagree.verdict, 'likely_ai_generated');
    assert.ok(disagree.confidence < agree.confidence);
  });

  test('Gemini fallback alone can never say "likely AI-generated" or "likely real"', () => {
    const high = combineSignals([classifier(0.99, true)], imagePipelineConfig());
    assert.equal(high.verdict, 'suspicious');
    assert.ok(high.confidence <= 55);
    assert.equal(combineSignals([classifier(0.05, true)], imagePipelineConfig()).verdict, 'inconclusive');
  });

  test('no usable signals → inconclusive with zero confidence', () => {
    const r = combineSignals([signal('ai_classifier', { status: 'unavailable', finding: 'neutral', strength: 'weak', summary: 'x' })], imagePipelineConfig());
    assert.deepEqual([r.verdict, r.confidence], ['inconclusive', 0]);
  });

  test('confidence never reaches 100, and respects IMAGE_MAX_CONFIDENCE', () => {
    const all = [
      s('c2pa', 'ai_generated', { strength: 'strong', details: { trusted: true } }),
      classifier(1),
      s('metadata', 'ai_generated', { strength: 'strong' }),
      s('manipulation', 'manipulated', { score: 0.99 }),
    ];
    assert.equal(combineSignals(all, imagePipelineConfig()).confidence, 95);
    process.env.IMAGE_MAX_CONFIDENCE = '90';
    assert.equal(combineSignals(all, imagePipelineConfig()).confidence, 90);
    process.env.IMAGE_MAX_CONFIDENCE = '100';
    assert.ok(combineSignals(all, imagePipelineConfig()).confidence < 100);
  });

  test('thresholds are configurable through env', () => {
    process.env.IMAGE_AI_FAKE_THRESHOLD = '0.8';
    assert.equal(combineSignals([classifier(0.85)], imagePipelineConfig()).verdict, 'likely_ai_generated');
  });

  test('reverse search adds context but never changes the verdict', () => {
    const rev = s('reverse_search', 'context', { details: { pages: [{ url: 'https://a', exact: true }] } });
    const base = combineSignals([classifier(0.05)], imagePipelineConfig());
    const withRev = combineSignals([classifier(0.05), rev], imagePipelineConfig());
    assert.equal(withRev.verdict, base.verdict);
    assert.equal(withRev.confidence, base.confidence);
    assert.ok(withRev.reasons.some((r) => r.includes('out of context')));
  });

  test('fewer signals → lower confidence cap', () => {
    const one = combineSignals([classifier(0.01)], imagePipelineConfig());
    const more = combineSignals([classifier(0.01), s('manipulation', 'supports_real'), s('metadata', 'neutral'), s('c2pa', 'neutral')], imagePipelineConfig());
    assert.ok(one.confidence < more.confidence, `${one.confidence} < ${more.confidence}`);
  });
});

// ---------- metadata ----------

describe('metadata consistency', () => {
  test('reads dimensions of JPEG and PNG', () => {
    assert.deepEqual(readImageDimensions(makeJpeg(640, 480)), { width: 640, height: 480 });
    assert.deepEqual(readImageDimensions(makePng(1024, 768)), { width: 1024, height: 768 });
  });

  test('Stable Diffusion parameters in a PNG → AI-generated (strong)', () => {
    const png = makePng(512, 768, { parameters: 'a cat\nSteps: 20, Sampler: Euler a, CFG scale: 7' });
    const r = checkMetadata(png, 'image/png');
    assert.equal(r.finding, 'ai_generated');
    assert.equal(r.strength, 'strong');
  });

  test('IPTC DigitalSourceType trainedAlgorithmicMedia in XMP → AI-generated', () => {
    const xmp = '<x:xmpmeta><rdf:Description Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></x:xmpmeta>';
    assert.equal(checkMetadata(makeJpeg(800, 600, xmp), 'image/jpeg').finding, 'ai_generated');
  });

  test('a caption that mentions OpenAI is not treated as a generator tag', () => {
    const xmp = '<x:xmpmeta><dc:description><rdf:Alt><rdf:li>OpenAI CEO speaks about DALL-E and Midjourney</rdf:li></rdf:Alt></dc:description><xmp:CreatorTool>Adobe Photoshop Lightroom Classic 13.0</xmp:CreatorTool></x:xmpmeta>';
    const r = checkMetadata(makeJpeg(4000, 3000, xmp), 'image/jpeg');
    assert.notEqual(r.finding, 'ai_generated');
    assert.ok(r.details!.flags.some((f: any) => f.code === 'editing_software'));
  });

  test('generator named in xmp:CreatorTool → AI-generated', () => {
    const xmp = '<x:xmpmeta><rdf:Description xmp:CreatorTool="Midjourney v6"/></x:xmpmeta>';
    assert.equal(checkMetadata(makeJpeg(1024, 1024, xmp), 'image/jpeg').finding, 'ai_generated');
  });

  test('AI-typical size without camera metadata is only a weak note', () => {
    const { flags } = analyzeMetadata(makePng(1024, 1024), 'image/png');
    assert.ok(flags.some((f) => f.code === 'ai_typical_size' && f.severity === 'weak'));
    assert.equal(checkMetadata(makePng(1024, 1024), 'image/png').finding, 'neutral');
  });

  test('does not re-read the C2PA manifest (APP11), so C2PA evidence is not double counted', () => {
    const r = checkMetadata(fs.readFileSync(path.join(FIXTURES, 'ai.jpg')), 'image/jpeg');
    assert.notEqual(r.finding, 'ai_generated');
  });

  test('face-retouching app → suspicious', () => {
    const xmp = '<x:xmpmeta><rdf:Description xmp:CreatorTool="Facetune2"/></x:xmpmeta>';
    assert.equal(checkMetadata(makeJpeg(1080, 1350, xmp), 'image/jpeg').finding, 'suspicious');
  });
});

// ---------- AI classifier providers ----------

describe('AI classifier', () => {
  test('parses Sightengine and Hive responses', () => {
    assert.equal(parseSightengine({ status: 'success', type: { ai_generated: 0.93 } }), 0.93);
    assert.throws(() => parseSightengine({ status: 'failure', error: { message: 'bad key' } }), /bad key/);
    const hive = parseHive({
      status: [{ response: { output: [{ classes: [
        { class: 'ai_generated', score: 0.98 }, { class: 'not_ai_generated', score: 0.02 }, { class: 'midjourney', score: 0.9 }, { class: 'dalle', score: 0.05 },
      ] }] } }],
    });
    assert.deepEqual(hive, { score: 0.98, likelySource: 'midjourney' });
  });

  test('not configured → unavailable, no network call', async () => {
    globalThis.fetch = (async () => assert.fail('fetch must not be called')) as any;
    const r = await classifyAiGenerated(Buffer.from('x'), 'image/jpeg', imagePipelineConfig(), new AbortController().signal);
    assert.equal(r.status, 'unavailable');
  });

  test('Sightengine request sends the genai model and file; score maps to a finding', async () => {
    process.env.SIGHTENGINE_API_USER = 'u';
    process.env.SIGHTENGINE_API_SECRET = 's';
    let sent: FormData | undefined;
    globalThis.fetch = (async (url: string, init: any) => {
      assert.match(url, /api\.sightengine\.com\/1\.0\/check\.json/);
      sent = init.body;
      return new Response(JSON.stringify({ status: 'success', type: { ai_generated: 0.62 } }));
    }) as any;
    const r = await classifyAiGenerated(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg', imagePipelineConfig(), new AbortController().signal);
    assert.equal(sent?.get('models'), 'genai');
    assert.ok(sent?.get('media') instanceof Blob);
    assert.deepEqual([r.status, r.finding, r.score], ['ran', 'suspicious', 0.62]);
  });

  test('provider HTTP error → error result (not a verdict)', async () => {
    process.env.HIVE_API_KEY = 'k';
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: 'quota' }), { status: 429 })) as any;
    const r = await classifyAiGenerated(Buffer.from('x'), 'image/png', imagePipelineConfig(), new AbortController().signal);
    assert.equal(r.status, 'error');
    assert.match(r.summary, /429/);
  });
});

// ---------- reverse image search ----------

describe('reverse image search', () => {
  const web = {
    pagesWithMatchingImages: [
      { url: 'https://news.example/a', pageTitle: 'Flood <b>photo</b>', fullMatchingImages: [{ url: 'x' }] },
      { url: 'https://blog.example/b', pageTitle: 'Other', partialMatchingImages: [{ url: 'y' }] },
    ],
    fullMatchingImages: [{ url: 'x' }],
    bestGuessLabels: [{ label: 'flood 2019' }],
  };

  test('parses web detection', () => {
    const p = parseWebDetection(web);
    assert.equal(p.pages.length, 2);
    assert.equal(p.pages[0].title, 'Flood photo');
    assert.equal(p.pages[0].exact, true);
    assert.equal(p.bestGuess, 'flood 2019');
  });

  test('not configured → unavailable with manual search links', async () => {
    const r = await reverseImageSearch(Buffer.from('x'), 'https://img.example/p.jpg', new AbortController().signal);
    assert.equal(r.status, 'unavailable');
    assert.ok(r.details!.manualLinks.some((l: any) => l.url.includes('tineye.com/search?url=https%3A%2F%2Fimg.example')));
  });

  test('calls Vision web detection and reports matches as context', async () => {
    process.env.GOOGLE_VISION_API_KEY = 'key';
    globalThis.fetch = (async (url: string, init: any) => {
      assert.match(url, /vision\.googleapis\.com\/v1\/images:annotate/);
      assert.equal(JSON.parse(init.body).requests[0].features[0].type, 'WEB_DETECTION');
      return new Response(JSON.stringify({ responses: [{ webDetection: web }] }));
    }) as any;
    const r = await reverseImageSearch(Buffer.from('img'), undefined, new AbortController().signal);
    assert.deepEqual([r.status, r.finding], ['ran', 'context']);
    assert.match(r.summary, /2 web page/);
  });
});

// ---------- C2PA ----------

describe('C2PA / Content Credentials', () => {
  test('interprets SDK output', () => {
    assert.equal(interpretC2pa({ present: false }).finding, 'neutral');
    assert.equal(interpretC2pa({ present: true, validationState: 'Valid', aiSourceTypes: ['x/trainedAlgorithmicMedia'], digitalSourceTypes: ['x/trainedAlgorithmicMedia'] }).finding, 'ai_generated');
    assert.equal(interpretC2pa({ present: true, validationState: 'Invalid', failures: ['assertion.dataHash.mismatch'] }).finding, 'suspicious');
    const trusted = interpretC2pa({ present: true, validationState: 'Trusted', digitalSourceTypes: ['http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture'] });
    assert.deepEqual([trusted.finding, trusted.strength], ['supports_real', 'strong']);
    // An untrusted signer claiming "camera capture" proves nothing
    const untrusted = interpretC2pa({ present: true, validationState: 'Valid', digitalSourceTypes: ['http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture'] });
    assert.equal(untrusted.finding, 'neutral');
  });

  const c2paTest = HAS_C2PA ? test : test.skip;
  const run = (name: string) => {
    const file = path.join(FIXTURES, name);
    return checkC2pa(file, fs.readFileSync(file), 30000);
  };

  c2paTest('real signed files: AI declaration, tampering, no manifest', async () => {
    assert.equal((await run('ai.jpg')).finding, 'ai_generated');
    const tampered = await run('tampered.jpg');
    assert.equal(tampered.details!.validationState, 'Invalid');
    const plain = await run('plain.jpg');
    assert.deepEqual([plain.status, plain.details!.present], ['ran', false]);
  });

  c2paTest('the bundled trust list is used by default, and a self-signed test certificate is not on it', async () => {
    delete process.env.C2PA_TRUST_ANCHORS;
    const byDefault = await run('camera.jpg');
    assert.equal(byDefault.details!.trustConfigured, true);
    assert.deepEqual([byDefault.finding, byDefault.details!.validationState], ['neutral', 'Valid']);
    process.env.C2PA_TRUST_ANCHORS = 'off';
    assert.equal((await run('camera.jpg')).details!.trustConfigured, false);
    delete process.env.C2PA_TRUST_ANCHORS;
  });

  c2paTest('trust list turns a camera-capture manifest into a "supports real" signal', async () => {
    assert.equal((await run('camera.jpg')).finding, 'neutral');
    process.env.C2PA_TRUST_ANCHORS = path.join(FIXTURES, 'ca.pem');
    const trusted = await run('camera.jpg');
    assert.deepEqual([trusted.finding, trusted.details!.validationState], ['supports_real', 'Trusted']);
  });
});

// ---------- TruFor ----------

describe('TruFor manipulation detection', () => {
  test('score above threshold → manipulated; below → supports real', () => {
    const cfg = imagePipelineConfig();
    assert.equal(interpretTrufor({ score: 0.91, tamperedFraction: 0.12 }, cfg).result.finding, 'manipulated');
    assert.equal(interpretTrufor({ score: 0.1 }, cfg).result.finding, 'supports_real');
    assert.equal(interpretTrufor({}, cfg).result.status, 'error');
  });

  test('TRUFOR_DIR unset → unavailable', async () => {
    const r = await detectManipulation('nope.jpg', imagePipelineConfig());
    assert.equal(r.result.status, 'unavailable');
  });

  // Exercises trufor_check.py end-to-end against a stub that writes the same .npz format as TruFor's test.py
  (HAS_NUMPY_CV2 ? test : test.skip)('adapter reads TruFor .npz output (stubbed test.py)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trufor-stub-'));
    fs.writeFileSync(
      path.join(dir, 'test.py'),
      [
        'import argparse, os, numpy as np',
        'p = argparse.ArgumentParser(); p.add_argument("-gpu"); p.add_argument("-in", dest="inp"); p.add_argument("-out")',
        'a = p.parse_args()',
        'm = np.zeros((32, 32), np.float32); m[:8, :8] = 0.9',
        'np.savez(os.path.join(a.out, os.path.basename(a.inp) + ".npz"), map=m, score=np.float32(0.83), conf=np.ones((32, 32)), imgsize=(32, 32))',
      ].join('\n')
    );
    process.env.TRUFOR_DIR = dir;
    const img = path.join(FIXTURES, 'plain.jpg');
    const { result, heatmap } = await detectManipulation(img, imagePipelineConfig());
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepEqual([result.status, result.finding], ['ran', 'manipulated']);
    assert.equal(Math.round(result.score! * 100), 83);
    assert.equal(result.details!.tamperedAreaPercent, 6.3);
    assert.match(heatmap!, /^data:image\/jpeg;base64,/);
  });
});

// ---------- orchestration ----------

describe('pipeline orchestration', () => {
  test('a signal that hangs becomes an error result instead of blocking', async () => {
    const r = await runSignal('reverse_search', 50, () => new Promise(() => {}));
    assert.equal(r.status, 'error');
    assert.match(r.summary, /Timed out/);
  });

  test('a signal that throws becomes an error result', async () => {
    const r = await runSignal('metadata', 1000, async () => {
      throw new Error('boom');
    });
    assert.deepEqual([r.status, r.finding], ['error', 'neutral']);
  });

  (HAS_C2PA ? test : test.skip)('end-to-end on a C2PA AI-declared image with mocked providers', async () => {
    process.env.SIGHTENGINE_API_USER = 'u';
    process.env.SIGHTENGINE_API_SECRET = 's';
    process.env.GOOGLE_VISION_API_KEY = 'k';
    globalThis.fetch = (async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes('sightengine') ? { status: 'success', type: { ai_generated: 0.97 } } : { responses: [{ webDetection: {} }] }
        )
      )) as any;
    const buffer = fs.readFileSync(path.join(FIXTURES, 'ai.jpg'));
    const report = buildImagePipelineReport(await collectImageSignals({ buffer, mimeType: 'image/jpeg' }), 10);
    const byId = Object.fromEntries(report.signals.map((x) => [x.id, x]));
    assert.equal(report.verdict, 'likely_ai_generated');
    assert.ok(report.confidence < 100);
    assert.equal(byId.c2pa.finding, 'ai_generated');
    assert.equal(byId.ai_classifier.engine, 'Sightengine (genai model)'); // dedicated classifier, not the Gemini fallback
    assert.equal(byId.manipulation.status, 'unavailable');
    assert.equal(byId.reverse_search.status, 'ran');
  });

  test('without a classifier key, Gemini\'s estimate is used as a labelled fallback', async () => {
    const report = buildImagePipelineReport(
      { signals: [signal('ai_classifier', { status: 'unavailable', finding: 'neutral', strength: 'weak', summary: 'none' })] },
      96
    );
    const ai = report.signals[0];
    assert.equal(ai.details!.fallback, true);
    assert.match(ai.engine!, /Gemini/);
    assert.equal(report.verdict, 'suspicious');
  });
});
