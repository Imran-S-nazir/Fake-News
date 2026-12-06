import { ImageSignalResult } from '../../src/types';
import { ImagePipelineConfig } from './config';
import { signal, unavailable, failed, imageBlob, extensionFor } from './shared';

type Provider = 'sightengine' | 'hive';

export function pickProvider(): Provider | null {
  const forced = (process.env.AI_CLASSIFIER_PROVIDER || '').trim().toLowerCase();
  const hasSightengine = !!(process.env.SIGHTENGINE_API_USER?.trim() && process.env.SIGHTENGINE_API_SECRET?.trim());
  const hasHive = !!process.env.HIVE_API_KEY?.trim();
  if (forced === 'sightengine') return hasSightengine ? 'sightengine' : null;
  if (forced === 'hive') return hasHive ? 'hive' : null;
  if (forced === 'none' || forced === 'off') return null;
  return hasSightengine ? 'sightengine' : hasHive ? 'hive' : null;
}

/** Sightengine "genai" model → probability the image is AI-generated. */
export function parseSightengine(json: any): number {
  if (json?.status !== 'success') throw new Error(json?.error?.message || 'Sightengine returned an error');
  const score = Number(json?.type?.ai_generated);
  if (!Number.isFinite(score)) throw new Error('Sightengine response had no type.ai_generated score');
  return score;
}

const HIVE_META_CLASSES = new Set(['ai_generated', 'not_ai_generated', 'none', 'inconclusive', 'deepfake', 'not_deepfake']);

/** Hive "AI-generated image detection" (v2 sync task) → probability + most likely generator. */
export function parseHive(json: any): { score: number; likelySource?: string } {
  const classes: Array<{ class: string; score: number }> | undefined = json?.status?.[0]?.response?.output?.[0]?.classes;
  if (!Array.isArray(classes)) throw new Error(json?.message || 'Hive response had no classes');
  const ai = classes.find((c) => c.class === 'ai_generated');
  if (!ai) throw new Error('Hive response had no ai_generated class');
  const source = classes
    .filter((c) => !HIVE_META_CLASSES.has(c.class) && c.score >= 0.5)
    .sort((a, b) => b.score - a.score)[0];
  return { score: Number(ai.score), likelySource: source?.class };
}

export function classifierSignal(
  score: number,
  cfg: ImagePipelineConfig,
  engine: string,
  extra: Record<string, any> = {},
  fallback = false
): ImageSignalResult {
  const pct = Math.round(score * 100);
  const src = extra.likelySource ? ` Most similar generator: ${extra.likelySource}.` : '';
  const caveat = fallback ? ' This is a general-purpose AI model\'s estimate, not a dedicated detector, so it is weighted lightly.' : '';
  if (score >= cfg.aiFake) {
    return signal('ai_classifier', {
      status: 'ran', finding: 'ai_generated', strength: fallback ? 'weak' : 'strong', engine, score,
      summary: `${pct}% likely AI-generated.${src}${caveat}`, details: { ...extra, fallback },
    });
  }
  if (score >= cfg.aiSuspicious) {
    return signal('ai_classifier', {
      status: 'ran', finding: 'suspicious', strength: fallback ? 'weak' : 'moderate', engine, score,
      summary: `${pct}% likely AI-generated: uncertain range, needs human review.${src}${caveat}`, details: { ...extra, fallback },
    });
  }
  return signal('ai_classifier', {
    status: 'ran', finding: 'supports_real', strength: fallback ? 'weak' : 'moderate', engine, score,
    summary: `${pct}% likely AI-generated: no strong sign of AI generation. This does not rule out editing of a real photo.${caveat}`,
    details: { ...extra, fallback },
  });
}

export interface FrameScore {
  /** Probability the frame is AI-generated (0–1). */
  ai: number;
  /** Probability a face in the frame is a deepfake / face swap (0–1); only when requested and supported. */
  deepfake?: number;
  likelySource?: string;
}

/**
 * Scores one image with the configured provider and returns the raw probabilities (used for video frames).
 * Throws on any provider error. `deepfake` is only available from Sightengine.
 */
export async function scoreImage(
  buffer: Buffer,
  mimeType: string,
  abort: AbortSignal,
  opts: { deepfake?: boolean } = {}
): Promise<{ provider: Provider; engine: string; score: FrameScore }> {
  const provider = pickProvider();
  if (!provider) throw new Error('No AI-image classifier configured');
  const form = new FormData();
  form.append('media', imageBlob(buffer, mimeType), `image.${extensionFor(mimeType)}`);

  if (provider === 'sightengine') {
    form.append('models', opts.deepfake ? 'genai,deepfake' : 'genai');
    form.append('api_user', process.env.SIGHTENGINE_API_USER!.trim());
    form.append('api_secret', process.env.SIGHTENGINE_API_SECRET!.trim());
    const res = await fetch('https://api.sightengine.com/1.0/check.json', { method: 'POST', body: form, signal: abort });
    const json = await res.json().catch(() => null);
    if (!json) throw new Error(`Sightengine HTTP ${res.status}`);
    const ai = parseSightengine(json);
    const df = Number(json?.type?.deepfake);
    return {
      provider,
      engine: opts.deepfake ? 'Sightengine (genai + deepfake models)' : 'Sightengine (genai model)',
      score: { ai, ...(opts.deepfake && Number.isFinite(df) ? { deepfake: df } : {}) },
    };
  }

  const url = process.env.HIVE_API_URL?.trim() || 'https://api.thehive.ai/api/v2/task/sync';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Token ${process.env.HIVE_API_KEY!.trim()}`, Accept: 'application/json' },
    body: form,
    signal: abort,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Hive HTTP ${res.status}${json?.message ? `: ${json.message}` : ''}`);
  const { score, likelySource } = parseHive(json);
  return { provider, engine: 'Hive (AI-generated image detection)', score: { ai: score, ...(likelySource ? { likelySource } : {}) } };
}

export async function classifyAiGenerated(
  buffer: Buffer,
  mimeType: string,
  cfg: ImagePipelineConfig,
  abort: AbortSignal
): Promise<ImageSignalResult> {
  const provider = pickProvider();
  if (!provider) {
    return unavailable(
      'ai_classifier',
      'No AI-image classifier configured. Set SIGHTENGINE_API_USER + SIGHTENGINE_API_SECRET or HIVE_API_KEY.'
    );
  }

  const form = new FormData();
  form.append('media', imageBlob(buffer, mimeType), `image.${extensionFor(mimeType)}`);

  if (provider === 'sightengine') {
    const engine = 'Sightengine (genai model)';
    form.append('models', 'genai');
    form.append('api_user', process.env.SIGHTENGINE_API_USER!.trim());
    form.append('api_secret', process.env.SIGHTENGINE_API_SECRET!.trim());
    const res = await fetch('https://api.sightengine.com/1.0/check.json', { method: 'POST', body: form, signal: abort });
    const json = await res.json().catch(() => null);
    if (!res.ok && !json) return failed('ai_classifier', `Sightengine HTTP ${res.status}`, engine);
    try {
      return classifierSignal(parseSightengine(json), cfg, engine);
    } catch (err: any) {
      return failed('ai_classifier', `Sightengine: ${err.message}`, engine);
    }
  }

  const engine = 'Hive (AI-generated image detection)';
  const url = process.env.HIVE_API_URL?.trim() || 'https://api.thehive.ai/api/v2/task/sync';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Token ${process.env.HIVE_API_KEY!.trim()}`, Accept: 'application/json' },
    body: form,
    signal: abort,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) return failed('ai_classifier', `Hive HTTP ${res.status}${json?.message ? `: ${json.message}` : ''}`, engine);
  try {
    const { score, likelySource } = parseHive(json);
    return classifierSignal(score, cfg, engine, likelySource ? { likelySource } : {});
  } catch (err: any) {
    return failed('ai_classifier', `Hive: ${err.message}`, engine);
  }
}
