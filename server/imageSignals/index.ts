import fs from 'fs';
import { ImagePipelineReport, ImageSignalResult } from '../../src/types';
import { LoadedMedia, writeTempMedia, ExifSummary } from '../mediaUtils';
import { imagePipelineConfig } from './config';
import { runSignal } from './shared';
import { checkC2pa } from './c2pa';
import { classifyAiGenerated, classifierSignal } from './aiClassifier';
import { checkMetadata } from './metadata';
import { detectManipulation } from './manipulation';
import { reverseImageSearch } from './reverseSearch';
import { combineSignals, VERDICT_LABELS } from './combine';

export interface CollectedSignals {
  signals: ImageSignalResult[];
  manipulationHeatmapDataUrl?: string;
}

/** Runs the five independent checks in parallel. Each one fails on its own without affecting the others. */
export async function collectImageSignals(
  media: LoadedMedia,
  opts: { sourceUrl?: string; exif?: ExifSummary } = {}
): Promise<CollectedSignals> {
  const cfg = imagePipelineConfig();
  const tempFile = writeTempMedia(media);
  let heatmap: string | undefined;
  try {
    const signals = await Promise.all([
      runSignal('c2pa', cfg.signalTimeoutMs, () => checkC2pa(tempFile, media.buffer, cfg.signalTimeoutMs)),
      runSignal('ai_classifier', cfg.signalTimeoutMs, (abort) => classifyAiGenerated(media.buffer, media.mimeType, cfg, abort)),
      runSignal('metadata', cfg.signalTimeoutMs, async () => checkMetadata(media.buffer, media.mimeType, opts.exif)),
      runSignal('manipulation', cfg.truforTimeoutMs + 5000, async () => {
        const out = await detectManipulation(tempFile, cfg);
        heatmap = out.heatmap;
        return out.result;
      }),
      runSignal('reverse_search', cfg.signalTimeoutMs, (abort) => reverseImageSearch(media.buffer, opts.sourceUrl, abort)),
    ]);
    return { signals, manipulationHeatmapDataUrl: heatmap };
  } finally {
    fs.unlink(tempFile, () => {});
  }
}

/**
 * Builds the final report. When no dedicated AI classifier is configured, Gemini's visual estimate (0–100)
 * stands in for it as a weak, clearly labelled fallback.
 */
export function buildImagePipelineReport(collected: CollectedSignals, geminiAiProbability?: number): ImagePipelineReport {
  const cfg = imagePipelineConfig();
  const signals = collected.signals.map((s) => {
    if (s.id !== 'ai_classifier' || s.status === 'ran' || geminiAiProbability === undefined) return s;
    const fb = classifierSignal(geminiAiProbability / 100, cfg, 'Gemini vision (fallback, uncalibrated)', { reasonForFallback: s.summary }, true);
    return { ...fb, durationMs: s.durationMs };
  });
  const { verdict, confidence, reasons } = combineSignals(signals, cfg);
  return {
    verdict,
    verdictLabel: VERDICT_LABELS[verdict],
    confidence,
    reasons,
    signals,
    thresholds: { aiFake: cfg.aiFake, aiSuspicious: cfg.aiSuspicious, manipulation: cfg.manipulation, maxConfidence: cfg.maxConfidence },
    manipulationHeatmapDataUrl: collected.manipulationHeatmapDataUrl,
  };
}

export { combineSignals } from './combine';
export { collectVideoSignals, buildVideoPipelineReport, keyFramesFromWorker } from './video';
