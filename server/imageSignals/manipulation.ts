import { ImageSignalResult } from '../../src/types';
import { runPythonJson } from '../pythonRunner';
import { ImagePipelineConfig } from './config';
import { signal, unavailable, failed } from './shared';

const ENGINE = 'TruFor (GRIP-UNINA, includes Noiseprint++)';

/** Maps trufor_check.py output to a signal. The heatmap is returned separately so it is not stored in history. */
export function interpretTrufor(data: any, cfg: ImagePipelineConfig): { result: ImageSignalResult; heatmap?: string } {
  const score = Number(data?.score);
  if (!Number.isFinite(score)) return { result: failed('manipulation', 'TruFor returned no score.', ENGINE) };
  const pct = Math.round(score * 100);
  const area = typeof data.tamperedFraction === 'number' ? Math.round(data.tamperedFraction * 1000) / 10 : undefined;
  const details = { tamperedAreaPercent: area, meanConfidence: data.meanConfidence, maxPixelProbability: data.maxPixelProbability };
  const result =
    score >= cfg.manipulation
      ? signal('manipulation', {
          status: 'ran',
          finding: 'manipulated',
          strength: score >= 0.8 ? 'strong' : 'moderate',
          engine: ENGINE,
          score,
          summary: `Integrity score ${pct}/100: signs of local manipulation (splicing, copy-move or inpainting)${
            area !== undefined ? `, covering about ${area}% of the image` : ''
          }. See the heatmap for where.`,
          details,
        })
      : signal('manipulation', {
          status: 'ran',
          finding: 'supports_real',
          strength: 'weak',
          engine: ENGINE,
          score,
          summary: `Integrity score ${pct}/100: no localized manipulation detected. TruFor targets edits to real photos; it is not an AI-generation detector.`,
          details,
        });
  return { result, heatmap: data.heatmapDataUrl };
}

export async function detectManipulation(tempFile: string, cfg: ImagePipelineConfig): Promise<{ result: ImageSignalResult; heatmap?: string }> {
  if (!process.env.TRUFOR_DIR?.trim()) {
    return { result: unavailable('manipulation', 'TruFor is not installed. Set TRUFOR_DIR to enable manipulation detection and localization (see README).', ENGINE) };
  }
  const outcome = await runPythonJson('trufor_check.py', [tempFile], { timeoutMs: cfg.truforTimeoutMs });
  if (outcome.ok) return interpretTrufor(outcome.data, cfg);
  if (outcome.data?.unavailable) return { result: unavailable('manipulation', outcome.message, ENGINE) };
  if (outcome.reason === 'timeout') {
    return { result: failed('manipulation', `TruFor timed out after ${Math.round(cfg.truforTimeoutMs / 1000)} s (raise TRUFOR_TIMEOUT_MS or use a GPU).`, ENGINE) };
  }
  return { result: failed('manipulation', `TruFor failed: ${(outcome.message || "").slice(0, 200)}`, ENGINE) };
}
