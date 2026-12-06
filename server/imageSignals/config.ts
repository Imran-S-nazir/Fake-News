/** Env-configurable thresholds for the image pipeline. Read on every call so tests and deploys can change them. */

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
}

export function imagePipelineConfig() {
  return {
    /** AI-classifier score at or above which an image is "likely AI-generated". */
    aiFake: num('IMAGE_AI_FAKE_THRESHOLD', 0.9, 0, 1),
    /** AI-classifier score at or above which an image is "suspicious". Below it the classifier supports "real". */
    aiSuspicious: num('IMAGE_AI_SUSPICIOUS_THRESHOLD', 0.5, 0, 1),
    /** TruFor global score at or above which an image is treated as possibly manipulated. */
    manipulation: num('IMAGE_MANIPULATION_THRESHOLD', 0.5, 0, 1),
    /** Upper bound for the displayed confidence. Never 100. */
    maxConfidence: Math.min(num('IMAGE_MAX_CONFIDENCE', 95, 50, 99), 99),
    signalTimeoutMs: num('IMAGE_SIGNAL_TIMEOUT_MS', 20000, 1000, 300000),
    truforTimeoutMs: num('TRUFOR_TIMEOUT_MS', 90000, 5000, 600000),
    /** Video: frames sampled for the AI classifier (each costs one classifier call; Sightengine: 5 operations). */
    videoAiFrames: Math.round(num('VIDEO_AI_FRAMES', 3, 0, 8)),
    /** Video: how many of those frames (from the middle out) also get the face-deepfake check (Sightengine only, +5 operations each). */
    videoDeepfakeFrames: Math.round(num('VIDEO_DEEPFAKE_FRAMES', 1, 0, 8)),
  };
}

export type ImagePipelineConfig = ReturnType<typeof imagePipelineConfig>;
