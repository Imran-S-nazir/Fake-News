import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

for (const k of ['SIGHTENGINE_API_USER', 'SIGHTENGINE_API_SECRET', 'HIVE_API_KEY', 'AI_CLASSIFIER_PROVIDER', 'GOOGLE_VISION_API_KEY', 'VIDEO_AI_FRAMES', 'VIDEO_DEEPFAKE_FRAMES']) {
  delete process.env[k];
}

const { readVideoMetadata, checkVideoMetadata } = await import('../imageSignals/videoMetadata');
const { videoClassifierSignal, deepfakeFrameIndices, keyFramesFromWorker, collectVideoSignals, buildVideoPipelineReport } = await import('../imageSignals/video');
const { imagePipelineConfig } = await import('../imageSignals/config');
const { combineSignals } = await import('../imageSignals/combine');
const { runForensicWorker } = await import('../forensicWorker');

// ---------- tiny MP4 / WebM builders ----------

const box = (type: string, ...children: Buffer[]) => {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
/** QuickTime udta text atom: 2-byte length, 2-byte language, text. */
const udtaText = (type: string, text: string) => {
  const t = Buffer.from(text, 'utf8');
  const h = Buffer.alloc(4);
  h.writeUInt16BE(t.length, 0);
  return box(type, h, t);
};
/** iTunes-style data box (type 1 = UTF-8). */
const dataBox = (text: string) => box('data', u32(1), u32(0), Buffer.from(text, 'utf8'));
const mvhd = (unix: number) => {
  const b = Buffer.alloc(100);
  b.writeUInt32BE(unix + 2082844800, 4); // creation time, 1904 epoch
  return box('mvhd', b);
};
function mp4({ udta = [] as Buffer[], keys = {} as Record<string, string>, created = Date.UTC(2025, 4, 1) / 1000 } = {}) {
  const names = Object.keys(keys);
  const keyEntries = names.map((n) => box('mdta', Buffer.from(n, 'latin1')));
  const keysBox = box('keys', u32(0), u32(names.length), ...keyEntries);
  const items = names.map((n, i) => {
    const item = box('xxxx', dataBox(keys[n]));
    item.writeUInt32BE(i + 1, 4); // ilst item type = 1-based key index
    return item;
  });
  const hdlr = box('hdlr', Buffer.alloc(8), Buffer.from('mdta'), Buffer.alloc(12), Buffer.from([0]));
  const meta = names.length ? [box('meta', hdlr, keysBox, box('ilst', ...items))] : [];
  return Buffer.concat([box('ftyp', Buffer.from('qt  '), u32(0)), box('moov', mvhd(created), box('udta', ...udta), ...meta)]);
}
function webm(fields: Record<number, string>) {
  const parts: Buffer[] = [Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80])];
  for (const [id, text] of Object.entries(fields)) {
    const t = Buffer.from(text, 'utf8');
    const idBuf = Buffer.alloc(2);
    idBuf.writeUInt16BE(Number(id));
    parts.push(idBuf, Buffer.from([0x80 | t.length]), t);
  }
  return Buffer.concat(parts);
}

describe('video container metadata', () => {
  test('MP4 from an iPhone: camera, software and creation date are read and support a real recording', () => {
    const buf = mp4({
      keys: {
        'com.apple.quicktime.make': 'Apple',
        'com.apple.quicktime.model': 'iPhone 15 Pro',
        'com.apple.quicktime.software': '17.4.1',
        'com.apple.quicktime.creationdate': '2025-05-01T10:20:30+0530',
      },
    });
    const md = readVideoMetadata(buf);
    assert.equal(md.container, 'mp4');
    assert.deepEqual([md.cameraMake, md.cameraModel, md.software, md.creationTime], ['Apple', 'iPhone 15 Pro', '17.4.1', '2025-05-01T10:20:30+0530']);
    const s = checkVideoMetadata(buf);
    assert.deepEqual([s.status, s.finding, s.label], ['ran', 'supports_real', 'Video metadata (container)']);
    assert.match(s.summary, /Recorded with Apple iPhone 15 Pro on 2025-05-01/);
  });

  test('mvhd creation time is used when there are no QuickTime keys', () => {
    assert.equal(readVideoMetadata(mp4({ created: Date.UTC(2024, 0, 2) / 1000 })).creationTime, '2024-01-02T00:00:00.000Z');
  });

  test('an AI video generator named as the encoder -> likely AI-generated', () => {
    const s = checkVideoMetadata(mp4({ udta: [udtaText('©too', 'Sora')] }));
    assert.deepEqual([s.finding, s.strength], ['ai_generated', 'strong']);
    assert.match(s.summary, /AI video generator .*"Sora"/);
  });

  test('IPTC trainedAlgorithmicMedia in embedded XMP -> likely AI-generated', () => {
    const xmp = Buffer.from(
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></x:xmpmeta>'
    );
    const s = checkVideoMetadata(Buffer.concat([mp4(), box('uuid', Buffer.alloc(16), xmp)]));
    assert.equal(s.finding, 'ai_generated');
    assert.match(s.summary, /AI source type \(trainedAlgorithmicMedia\)/);
  });

  test('a face-swap app is suspicious; a normal editor is only a weak note; LumaFusion is not mistaken for Luma AI', () => {
    assert.equal(checkVideoMetadata(mp4({ udta: [udtaText('©swr', 'Reface 4.2')] })).finding, 'suspicious');
    const edited = checkVideoMetadata(mp4({ udta: [udtaText('©swr', 'LumaFusion 4.1')] }));
    assert.equal(edited.finding, 'neutral');
    assert.match(edited.summary, /Edited or exported with a video editor \("LumaFusion 4\.1"\)/);
  });

  test('WebM re-encoded by FFmpeg: MuxingApp / WritingApp read, re-encoding explained, not counted against it', () => {
    const s = checkVideoMetadata(webm({ 0x4d80: 'Lavf60.16.100', 0x5741: 'Lavf60.16.100' }));
    assert.deepEqual([s.status, s.finding], ['ran', 'neutral']);
    assert.match(s.summary, /Re-encoded or converted by "Lavf60\.16\.100"/);
    assert.equal(s.details!.container, 'webm');
  });

  test('unknown container and garbage do not throw', () => {
    assert.equal(checkVideoMetadata(Buffer.from('not a video at all')).status, 'skipped');
    // An MP4 whose first box claims to be longer than the file: recognised, parsed safely, nothing invented
    const corrupt = readVideoMetadata(Buffer.concat([Buffer.from([0, 0, 0, 0xff]), Buffer.from('ftyp'), Buffer.alloc(8)]));
    assert.deepEqual([corrupt.container, corrupt.cameraMake, corrupt.tools], ['mp4', undefined, []]);
  });
});

describe('combining frame scores', () => {
  const cfg = imagePipelineConfig();
  const frames = (...ai: number[]) => ai.map((a, i) => ({ timestamp: `00:0${i}.00`, ai: a }));

  test('all frames AI -> ai_generated with the median score', () => {
    const s = videoClassifierSignal(frames(0.99, 0.97, 0.98), cfg, 'test');
    assert.deepEqual([s.finding, s.score], ['ai_generated', 0.98]);
    assert.match(s.summary, /Median across 3 frame\(s\): 98%/);
  });

  test('all frames real -> supports_real, and the summary says what was not checked', () => {
    const s = videoClassifierSignal(frames(0.01, 0.02, 0.0), cfg, 'test');
    assert.equal(s.finding, 'supports_real');
    assert.match(s.summary, /Frames between them, and the audio, were not checked/);
  });

  test('one AI frame among real ones -> suspicious (possible inserted segment), not averaged away', () => {
    const s = videoClassifierSignal(frames(0.02, 0.97, 0.01), cfg, 'test');
    assert.deepEqual([s.finding, s.score, s.details!.partial], ['suspicious', 0.97, true]);
    assert.match(s.summary, /part of the video may be AI-generated/);
  });

  test('a high face-deepfake score raises an otherwise real-looking clip', () => {
    const s = videoClassifierSignal([{ timestamp: '00:01.00', ai: 0.03 }, { timestamp: '00:02.00', ai: 0.02, deepfake: 0.95 }], cfg, 'test');
    assert.equal(s.finding, 'ai_generated');
    assert.match(s.summary, /A face in the video scored 95% likely deepfake/);
  });

  test('deepfake frames are taken from the middle outwards', () => {
    assert.deepEqual(deepfakeFrameIndices(3, 1), [1]);
    assert.deepEqual(deepfakeFrameIndices(5, 3), [2, 3, 1]);
    assert.deepEqual(deepfakeFrameIndices(4, 0), []);
    assert.deepEqual(deepfakeFrameIndices(2, 5), [0, 1]);
  });

  test('worker key frames become buffers; malformed entries are dropped', () => {
    const kf = keyFramesFromWorker({ keyFrames: [{ timestamp: '00:01.00', dataUrl: 'data:image/jpeg;base64,/9j/AA==' }, { timestamp: 'x', dataUrl: 'nope' }, null] });
    assert.equal(kf.length, 1);
    assert.deepEqual([kf[0].timestamp, kf[0].buffer[0], kf[0].buffer[1]], ['00:01.00', 0xff, 0xd8]);
    assert.deepEqual(keyFramesFromWorker(null), []);
  });
});

describe('video verdict', () => {
  const cfg = imagePipelineConfig();
  test('video wording and the trusted-credentials reason', () => {
    const signals: any[] = [
      { id: 'c2pa', status: 'ran', finding: 'neutral', strength: 'moderate', details: { trusted: true, signer: { commonName: 'Truepic Lens SDK', issuer: 'Truepic' } } },
      { id: 'ai_classifier', status: 'ran', finding: 'supports_real', strength: 'moderate', score: 0.01, details: {} },
      { id: 'metadata', status: 'ran', finding: 'neutral', strength: 'weak' },
    ];
    const r = combineSignals(signals, cfg, 'video');
    assert.equal(r.verdict, 'likely_real');
    assert.ok(r.reasons.some((x) => /AI classifier \(sampled video frames\) scores it 1%/.test(x)), r.reasons.join('|'));
    assert.ok(r.reasons.some((x) => /Trusted Content Credentials \(Truepic Lens SDK \/ Truepic\) are intact/.test(x)));
    assert.ok(r.reasons.some((x) => /No manipulation model runs on video/.test(x)));
  });
});

// ---------- end to end with a generated clip (needs Python + OpenCV) ----------

function hasCv2(): boolean {
  for (const bin of [process.env.PYTHON_BIN, 'python', 'py', 'python3'].filter(Boolean) as string[]) {
    try {
      execFileSync(bin, ['-c', 'import cv2, pywt'], { stdio: 'ignore', timeout: 20000 });
      return true;
    } catch {
      /* try next */
    }
  }
  return false;
}
const HAS_CV2 = hasCv2();
const cvTest = HAS_CV2 ? test : test.skip;

describe('key frames from a real video file', () => {
  let clip: Buffer;
  beforeEach(() => {
    if (clip || !HAS_CV2) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-video-'));
    const out = path.join(dir, 'clip.avi');
    const script = `
import cv2, numpy as np
w = cv2.VideoWriter(r"${out.replace(/\\/g, '\\\\')}", cv2.VideoWriter_fourcc(*"MJPG"), 10, (320, 240))
rng = np.random.default_rng(1)
for i in range(40):
    f = np.full((240, 320, 3), 60 + i * 4, np.uint8)
    f = cv2.add(f, rng.integers(0, 30, f.shape, dtype=np.uint8))
    cv2.circle(f, (40 + i * 6, 120), 25, (0, 0, 255), -1)
    w.write(f)
w.release()
`;
    for (const bin of [process.env.PYTHON_BIN, 'python', 'py', 'python3'].filter(Boolean) as string[]) {
      try {
        execFileSync(bin, ['-c', script], { stdio: 'ignore', timeout: 30000 });
        break;
      } catch {
        /* try next */
      }
    }
    clip = fs.readFileSync(out);
  });

  cvTest('the worker returns the requested number of key frames as JPEGs, spread across the clip', async () => {
    const worker = await runForensicWorker({ buffer: clip, mimeType: 'video/x-msvideo' }, 'video', { keyFrames: 3 });
    assert.ok(worker && !worker.error, JSON.stringify(worker).slice(0, 200));
    assert.equal(worker.keyFrames.length, 3);
    const frames = keyFramesFromWorker(worker);
    assert.equal(frames.length, 3);
    assert.ok(frames.every((f) => f.buffer[0] === 0xff && f.buffer[1] === 0xd8));
    assert.deepEqual(frames.map((f) => f.timestamp), ['00:00.50', '00:01.90', '00:03.30']);
    assert.ok(Array.isArray(worker.frameAnalysis) && worker.frameAnalysis.length > 0);
  });

  cvTest('without a classifier the video report says so and stays inconclusive, never guessing', async () => {
    const worker = await runForensicWorker({ buffer: clip, mimeType: 'video/x-msvideo' }, 'video', { keyFrames: 2 });
    const collected = await collectVideoSignals({ buffer: clip, mimeType: 'video/x-msvideo' }, keyFramesFromWorker(worker));
    const report = buildVideoPipelineReport(collected);
    const ai = report.signals.find((s) => s.id === 'ai_classifier')!;
    assert.deepEqual([ai.status, ai.label], ['unavailable', 'AI-generated / deepfake classifier (sampled frames)']);
    assert.equal(report.signals.find((s) => s.id === 'manipulation')!.status, 'unavailable');
    assert.equal(report.verdict, 'inconclusive');
  });
});

describe('"not AI" is not "real"', () => {
  const cfg = imagePipelineConfig();
  const lowAi = { id: 'ai_classifier', status: 'ran', finding: 'supports_real', strength: 'moderate', score: 0.0, details: {} };

  test('live bug: a computer-drawn video with a 0% AI score and no camera data is "No sign of AI generation", not "Likely real"', () => {
    const r = combineSignals([{ id: 'c2pa', status: 'ran', finding: 'neutral', strength: 'weak', details: {} }, lowAi, { id: 'metadata', status: 'ran', finding: 'neutral', strength: 'weak' }] as any, cfg, 'video');
    assert.equal(r.verdict, 'no_ai_detected');
    assert.ok(r.reasons.some((x) => /Nothing confirms a real camera recording/.test(x)), r.reasons.join('|'));
  });

  test('camera metadata or a clean manipulation check still gives "Likely real"', () => {
    const cam = combineSignals([lowAi, { id: 'metadata', status: 'ran', finding: 'supports_real', strength: 'moderate' }] as any, cfg, 'image');
    assert.equal(cam.verdict, 'likely_real');
    const clean = combineSignals([lowAi, { id: 'manipulation', status: 'ran', finding: 'supports_real', strength: 'moderate', score: 0.1 }] as any, cfg, 'image');
    assert.equal(clean.verdict, 'likely_real');
  });
});
