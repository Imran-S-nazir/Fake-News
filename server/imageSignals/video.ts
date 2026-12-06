import fs from 'fs';
import { ImagePipelineReport, ImageSignalId, ImageSignalResult } from '../../src/types';
import { LoadedMedia, writeTempMedia } from '../mediaUtils';
import { imagePipelineConfig, ImagePipelineConfig } from './config';
import { runSignal, signal, unavailable, failed } from './shared';
import { checkC2pa } from './c2pa';
import { classifierSignal, pickProvider, scoreImage, FrameScore } from './aiClassifier';
import { checkVideoMetadata } from './videoMetadata';
import { reverseImageSearch } from './reverseSearch';
import { combineSignals, VERDICT_LABELS } from './combine';
import type { CollectedSignals } from './index';

/**
 * Video version of the five-signal pipeline. The same verdict rules apply; the signals are adapted:
 *  - Content Credentials: the C2PA SDK reads MP4 / MOV manifests directly.
 *  - AI classifier: a few key frames are scored; the median is used, and one strongly AI frame among real ones
 *    is reported as "suspicious" (a possibly inserted AI segment). The middle frame(s) also get a face-deepfake score.
 *  - Metadata: the container's own metadata (encoder, camera, creation time, AI-generator tags).
 *  - Manipulation: no video model yet (TruFor is image-only), shown as not available.
 *  - Reverse search: one key frame, context only.
 */

export interface KeyFrame {
  timestamp: string;
  buffer: Buffer;
}

const VIDEO_LABELS: Record<ImageSignalId, string> = {
  c2pa: 'Content Credentials (C2PA)',
  ai_classifier: 'AI-generated / deepfake classifier (sampled frames)',
  metadata: 'Video metadata (container)',
  manipulation: 'Manipulation detection',
  reverse_search: 'Reverse search (key frame)',
};

const relabel = (s: ImageSignalResult): ImageSignalResult => ({ ...s, label: VIDEO_LABELS[s.id] });

/** Turns the worker's JPEG data URLs into buffers. */
export function keyFramesFromWorker(worker: any): KeyFrame[] {
  const list: any[] = Array.isArray(worker?.keyFrames) ? worker.keyFrames : [];
  return list
    .filter((k) => typeof k?.dataUrl === 'string' && k.dataUrl.startsWith('data:image/jpeg;base64,'))
    .map((k) => ({ timestamp: String(k.timestamp || ''), buffer: Buffer.from(k.dataUrl.split(',', 2)[1], 'base64') }));
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Indices of the frames that also get the deepfake check: the middle one first, then outwards. */
export function deepfakeFrameIndices(count: number, wanted: number): number[] {
  const mid = Math.floor((count - 1) / 2);
  const order: number[] = [];
  for (let d = 0; order.length < count; d++) {
    if (d === 0) order.push(mid);
    else {
      if (mid + d < count) order.push(mid + d);
      if (mid - d >= 0 && order.length < count) order.push(mid - d);
    }
  }
  return order.slice(0, Math.max(0, Math.min(wanted, count)));
}

/**
 * Combines per-frame scores into one classifier signal. Exported for tests.
 *  - AI score = median across frames (one odd frame does not decide the clip).
 *  - If the median looks real but one frame is >= aiFake, the clip is "suspicious": part of it may be AI-generated.
 *  - Deepfake score (face swap) = highest across the checked frames; it raises the score when higher.
 */
export function videoClassifierSignal(
  frames: Array<{ timestamp: string } & FrameScore>,
  cfg: ImagePipelineConfig,
  engine: string
): ImageSignalResult {
  const ai = frames.map((f) => f.ai);
  const med = median(ai);
  const max = Math.max(...ai);
  const dfs = frames.map((f) => f.deepfake).filter((d): d is number => typeof d === 'number');
  const df = dfs.length ? Math.max(...dfs) : undefined;
  const perFrame = frames.map((f) => ({ timestamp: f.timestamp, ai: f.ai, ...(f.deepfake !== undefined ? { deepfake: f.deepfake } : {}) }));
  const frameList = frames.map((f) => `${f.timestamp} ${pct(f.ai)}`).join(', ');
  const dfText = df !== undefined ? ` Face-deepfake check: ${pct(df)} (this score is also low when no face is visible).` : '';
  const details = { frames: perFrame, medianAi: med, maxAi: max, deepfake: df, framesChecked: frames.length };

  // One strongly AI frame in an otherwise real-looking clip: flag for review instead of averaging it away
  if (med < cfg.aiSuspicious && max >= cfg.aiFake && frames.length > 1) {
    return signal('ai_classifier', {
      status: 'ran', finding: 'suspicious', strength: 'moderate', engine, score: max,
      summary: `Most frames look real (median ${pct(med)} AI), but one frame scored ${pct(max)}: part of the video may be AI-generated or edited. Frames: ${frameList}.${dfText}`,
      details: { ...details, partial: true },
    });
  }

  const score = df !== undefined ? Math.max(med, df) : med;
  const base = classifierSignal(score, cfg, engine);
  const lead =
    df !== undefined && df > med && df >= cfg.aiSuspicious
      ? `A face in the video scored ${pct(df)} likely deepfake (face swap).`
      : `Median across ${frames.length} frame(s): ${pct(med)} likely AI-generated.`;
  const tail =
    base.finding === 'supports_real'
      ? ' No strong sign of AI generation in the sampled frames. Frames between them, and the audio, were not checked.'
      : base.finding === 'suspicious'
      ? ' Uncertain range: needs human review.'
      : '';
  return { ...base, summary: `${lead} Frames: ${frameList}.${dfText}${tail}`, details };
}

async function classifyFrames(frames: KeyFrame[], cfg: ImagePipelineConfig, abort: AbortSignal): Promise<ImageSignalResult> {
  if (!pickProvider()) {
    return unavailable('ai_classifier', 'No AI-image classifier configured. Set SIGHTENGINE_API_USER + SIGHTENGINE_API_SECRET or HIVE_API_KEY.');
  }
  if (!frames.length) {
    return failed('ai_classifier', 'No video frames could be extracted for the classifier (requires Python with opencv-python).');
  }
  const deepfakeAt = new Set(deepfakeFrameIndices(frames.length, cfg.videoDeepfakeFrames));
  let engine = '';
  const scored = await Promise.all(
    frames.map(async (f, i) => {
      try {
        const out = await scoreImage(f.buffer, 'image/jpeg', abort, { deepfake: deepfakeAt.has(i) });
        if (!engine || out.engine.includes('deepfake')) engine = out.engine;
        return { timestamp: f.timestamp, ...out.score };
      } catch (err: any) {
        console.warn('[VideoClassifier] frame', f.timestamp, err?.message || err);
        return null;
      }
    })
  );
  const ok = scored.filter((s): s is { timestamp: string } & FrameScore => !!s);
  if (!ok.length) return failed('ai_classifier', 'The classifier failed on every sampled frame.', engine || undefined);
  const result = videoClassifierSignal(ok, cfg, `${engine} on ${ok.length} frame(s)`);
  if (ok.length < frames.length) result.summary += ` (${frames.length - ok.length} frame(s) could not be scored.)`;
  return result;
}

/** Runs the video signals in parallel. Each one fails on its own without affecting the others. */
export async function collectVideoSignals(
  media: LoadedMedia,
  frames: KeyFrame[],
  opts: { sourceUrl?: string } = {}
): Promise<CollectedSignals> {
  const cfg = imagePipelineConfig();
  const tempFile = writeTempMedia(media);
  try {
    const middle = frames[Math.floor((frames.length - 1) / 2)];
    const signals = await Promise.all([
      runSignal('c2pa', cfg.signalTimeoutMs, () => checkC2pa(tempFile, media.buffer, cfg.signalTimeoutMs)),
      runSignal('ai_classifier', cfg.signalTimeoutMs + 10000, (abort) => classifyFrames(frames, cfg, abort)),
      runSignal('metadata', cfg.signalTimeoutMs, async () => checkVideoMetadata(media.buffer)),
      runSignal('manipulation', 1000, async () =>
        signal('manipulation', {
          status: 'unavailable',
          finding: 'neutral',
          strength: 'weak',
          summary:
            'No manipulation model runs on video yet (TruFor works on images only). The frame-noise consistency check is shown separately as a weak indicator.',
        })
      ),
      runSignal('reverse_search', cfg.signalTimeoutMs, (abort) =>
        middle
          ? reverseImageSearch(middle.buffer, opts.sourceUrl, abort)
          : Promise.resolve(unavailable('reverse_search', 'No key frame was available for reverse search.'))
      ),
    ]);
    return { signals: signals.map(relabel) };
  } finally {
    fs.unlink(tempFile, () => {});
  }
}

/** Builds the video report; Gemini's estimate is a weak fallback only when no classifier ran (same as images). */
export function buildVideoPipelineReport(collected: CollectedSignals, geminiAiProbability?: number): ImagePipelineReport {
  const cfg = imagePipelineConfig();
  const signals = collected.signals.map((s) => {
    if (s.id !== 'ai_classifier' || s.status === 'ran' || geminiAiProbability === undefined) return s;
    const fb = classifierSignal(geminiAiProbability / 100, cfg, 'Gemini vision (fallback, uncalibrated)', { reasonForFallback: s.summary }, true);
    return { ...relabel(fb), durationMs: s.durationMs };
  });
  const { verdict, confidence, reasons } = combineSignals(signals, cfg, 'video');
  return {
    verdict,
    verdictLabel: VERDICT_LABELS[verdict],
    confidence,
    reasons,
    signals,
    thresholds: { aiFake: cfg.aiFake, aiSuspicious: cfg.aiSuspicious, manipulation: cfg.manipulation, maxConfidence: cfg.maxConfidence },
  };
}
