import { VerificationResult, MediaForensicsReport } from '../src/types';
import { verifyWithRAGAndGemini, analyzeMediaForensics, getGeminiAI, reviewAndReadImage, isTextImage } from './geminiService';
import { pickProvider } from './imageSignals/aiClassifier';
import { loadMedia } from './mediaUtils';
import { saveVerification } from './db';
import { detectRedFlags } from './redFlags';
import { findSimilarRumour, reuseRumour, rumourNote, rememberRumour, reuseThreshold } from './rumourMemory';
import {
  withResultCache,
  cacheKey,
  cacheTtlMs,
  normalizeForCache,
  hashMedia,
  isCompleteVerification,
  asReusedVerification,
} from './resultCache';

/**
 * The verification pipeline shared by the web API (server/routes/api.ts) and the Telegram bot (server/telegramBot.ts):
 * runs a check (with the result cache), applies the media verdict rules, and saves results to history.
 */

export type InputType = VerificationResult['inputType'];

/** Saves a result to history (heatmaps stripped). Results where nothing was checked are not saved. */
export async function persistResult(result: VerificationResult, userId?: string | null): Promise<void> {
  // Nothing was checked when the AI was unreachable; saving it would count as a real UNVERIFIED check
  if (result.analysisPerformed === false) return;
  // Heatmap images are large base64 blobs; keep them in the live response only
  const stored: VerificationResult = result.media_forensics
    ? {
        ...result,
        media_forensics: {
          ...result.media_forensics,
          elaHeatmapDataUrl: undefined,
          noiseAnalysis: result.media_forensics.noiseAnalysis && { ...result.media_forensics.noiseAnalysis, heatmapDataUrl: undefined },
          imagePipeline: result.media_forensics.imagePipeline && { ...result.media_forensics.imagePipeline, manipulationHeatmapDataUrl: undefined },
        },
      }
    : result;
  await saveVerification({
    id: result.id,
    user_id: userId || null,
    input_type: result.inputType,
    input_content: result.inputContent,
    language: result.language,
    verdict: result.verdict,
    confidence: result.confidence,
    claim: result.claim,
    summary: result.summary,
    result_json: JSON.stringify(stored),
    created_at: result.timestamp,
  });
}

/** Shared pipeline for every verification entry point. */
export async function runVerification(
  content: string,
  type: InputType,
  language: string,
  claimContext?: string,
  opts: { fresh?: boolean } = {}
): Promise<{ result: VerificationResult; cached: boolean }> {
  const ctx = (claimContext || '').trim();
  const ctxKey = normalizeForCache(ctx, 'text');

  if (type === 'image' || type === 'video') {
    const media = await loadMedia(content.trim());
    const analyse = async () => {
      // Images: ONE Gemini call reads the text and does the visual review. The forensics use that review instead of
      // asking Gemini again, and start their other checks (pixels, classifier, C2PA) right away.
      // Videos: when a dedicated classifier is configured and the claim check watches the whole video itself,
      // the separate visual review adds nothing, so it is skipped.
      const imageJob = type === 'image' ? reviewAndReadImage(media) : null;
      const skipVision = type === 'video' && !!pickProvider() && !!media && media.buffer.length <= 8 * 1024 * 1024;
      const forensicsJob = analyzeMediaForensics(content, type, media, imageJob ? { visionJob: imageJob } : { skipVision });
      const imageText = imageJob ? (await imageJob).reading : null;
      const [result, forensics] = await Promise.all([
        verifyWithRAGAndGemini(content, type, language, { claimContext: ctx || undefined, media, imageText }),
        forensicsJob,
      ]);
      if (type === 'image' && !imageText && media && getGeminiAI() && result.analysisPerformed !== false) {
        result.limitations = [
          ...(result.limitations || []),
          'The text in the image could not be read (the AI service did not respond in time), so any claim written in it was not fact-checked.',
        ];
      }
      return applyMediaVerdict(result, forensics);
    };
    // Red flags in screenshots and forwards come from the text read from the image
    const mediaText = (r: VerificationResult) => [r.imageText?.text || '', ctx].filter(Boolean).join('\n');
    if (!media) {
      const r = await analyse();
      return { result: withRedFlags(r, mediaText(r), language), cached: false };
    }
    // Same file bytes = same media, whatever its name or URL
    const out = await withResultCache({
      kind: `verify-${type}`,
      key: cacheKey(['verify', type, language, ctxKey, hashMedia(media.buffer)]),
      ttlMs: cacheTtlMs('media'),
      fresh: opts.fresh,
      compute: analyse,
      cacheable: isCompleteVerification,
    });
    if (!out.hit) return { result: withRedFlags(out.value, mediaText(out.value), language), cached: false };
    const reused = asReusedVerification(out.value, out.cachedAt);
    // The same file may have come from a different URL: show this request's input
    const display = content.trim().startsWith('data:') ? `[Uploaded ${type}]` : content.trim();
    reused.inputContent = ctx ? `${display} — ${ctx}` : display;
    return { result: withRedFlags(reused, mediaText(reused), language), cached: true };
  }

  // Rumour memory: a near-identical copy of a remembered debunk is answered at once; a similar one gets a note.
  // Re-check (fresh) always runs a new analysis.
  const message = [content, ctx].filter(Boolean).join('\n');
  const usesMemory = type === 'text' || type === 'social';
  let noteHit: Awaited<ReturnType<typeof findSimilarRumour>> = null;
  if (usesMemory && !opts.fresh) {
    const hit = await findSimilarRumour(message, language);
    if (hit && hit.similarity >= reuseThreshold()) {
      const reused = await reuseRumour(hit, content.trim());
      if (reused) return { result: withRedFlags(reused, message, language), cached: true };
    }
    noteHit = hit;
  }

  const out = await withResultCache({
    kind: `verify-${type}`,
    key: cacheKey(['verify', type, language, ctxKey, normalizeForCache(content, type)]),
    ttlMs: cacheTtlMs('text'),
    fresh: opts.fresh,
    compute: () => verifyWithRAGAndGemini(content, type, language, { claimContext: ctx || undefined }),
    cacheable: isCompleteVerification,
  });
  const result = out.hit ? asReusedVerification(out.value, out.cachedAt) : out.value;
  if (usesMemory && !out.hit) await rememberRumour(result, message);
  if (noteHit && !result.rumourMatch) result.rumourMatch = rumourNote(noteHit);
  // Red flags are read from the message itself (not a link's address)
  return { result: withRedFlags(result, type === 'url' ? ctx : message, language), cached: out.hit };
}

/** Adds the manipulation tactics found in the message text (rules only, no AI). */
function withRedFlags(result: VerificationResult, text: string, language: string): VerificationResult {
  const flags = detectRedFlags(text, language);
  if (flags.length) result.redFlags = flags;
  else delete result.redFlags;
  return result;
}

/**
 * Attaches the media forensics to a verification. When the media checks find manipulation or AI generation with at
 * least MEDIUM confidence, the verdict becomes MANIPULATED MEDIA, and the confidence and explanation are rewritten to
 * match, so the result never shows "Manipulated" next to text saying nothing was checked.
 */
export function applyMediaVerdict(result: VerificationResult, forensics: MediaForensicsReport): VerificationResult {
  result.media_forensics = forensics;
  const flagged =
    (forensics.assessment === 'Potentially Manipulated' || forensics.assessment === 'Synthetic / AI-Generated') &&
    forensics.confidence !== 'LOW';
  const what = forensics.assessment === 'Synthetic / AI-Generated' ? 'likely AI-generated' : 'likely edited or manipulated';
  const pipeline = forensics.imagePipeline;
  const kind = result.inputType === 'video' || forensics.mediaType === 'video' ? 'video' : 'image';
  const detail = pipeline && pipeline.verdict !== 'inconclusive' ? ` (combined ${kind} checks: ${pipeline.verdictLabel}, ${pipeline.confidence}% confidence)` : '';

  // Screenshots, forwards and notices: the verdict is about their text. A "real" (not AI-generated) picture says
  // nothing about whether the text is true, and a detector flag must not hide the fact-check of the claim.
  if (isTextImage(result.imageText)) {
    if (pipeline?.verdict === 'likely_real' || pipeline?.verdict === 'no_ai_detected') {
      pipeline.verdictLabel = 'No sign of AI generation';
      pipeline.reasons.unshift('This image is mostly text. These checks only show whether the picture was AI-generated or edited, not whether its text is true.');
    }
    result.limitations = [
      'The image is mostly text (a screenshot, forward or notice), so the verdict is about its text. The image checks only test whether the picture itself was AI-generated or edited.',
      ...(result.limitations || []),
    ];
    if (flagged) {
      result.summary = `${result.summary} The image checks also found the picture is ${what}${detail}.`;
    }
    return result;
  }

  if (!flagged) return result;
  const claimPart =
    result.analysisPerformed === false
      ? 'The AI analysis of the accompanying claim did not run (the AI service did not respond), so this verdict is based on the media checks only.'
      : `Claim analysis: ${result.summary}`;

  result.verdict = 'MANIPULATED MEDIA';
  result.confidence = forensics.confidence;
  result.summary = `The media checks found this ${kind} is ${what}${detail}. ${claimPart}`;
  result.limitations = [
    'The verdict was set to MANIPULATED MEDIA by the image/video forensic checks, which are statistical indicators, not proof.',
    ...(result.limitations || []),
  ];
  return result;
}

