import { ImageSignalId, ImageSignalResult, ImageVerdict } from '../../src/types';
import { ImagePipelineConfig } from './config';

export const VERDICT_LABELS: Record<ImageVerdict, string> = {
  likely_real: 'Likely real',
  no_ai_detected: 'No sign of AI generation',
  suspicious: 'Suspicious: needs review',
  likely_ai_generated: 'Likely AI-generated',
  inconclusive: 'Inconclusive',
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * Combines the signals into one verdict and a confidence (0..maxConfidence, never 100).
 *
 * Rules, in order:
 *  1. likely_ai_generated: Content Credentials declare AI, metadata names an AI generator,
 *     or a dedicated classifier scores >= aiFake.
 *  2. suspicious: classifier in [aiSuspicious, aiFake), TruFor >= manipulation threshold, Content Credentials
 *     broken by later edits, face-retouching metadata, or the fallback (Gemini) estimate >= aiSuspicious.
 *  3. likely_real: trusted Content Credentials record a camera capture, or a dedicated classifier scores < aiSuspicious
 *     AND something positively supports a real capture (camera metadata, intact credentials from a trusted signer, or a
 *     manipulation check that ran clean).
 *     A low classifier score alone only rules out AI generation: that is no_ai_detected ("No sign of AI generation"),
 *     never "likely real" (a drawn, rendered or edited picture is not AI-generated either).
 *  4. otherwise inconclusive.
 * Reverse image search never changes the verdict; it only adds context.
 */
export function combineSignals(
  signals: ImageSignalResult[],
  cfg: ImagePipelineConfig,
  kind: 'image' | 'video' = 'image'
): { verdict: ImageVerdict; confidence: number; reasons: string[] } {
  const noun = kind;
  const classifierName = kind === 'video' ? 'AI classifier (sampled video frames)' : 'AI-image classifier';
  const get = (id: ImageSignalId) => signals.find((s) => s.id === id && s.status === 'ran');
  const c2pa = get('c2pa');
  const ai = get('ai_classifier');
  const meta = get('metadata');
  const manip = get('manipulation');
  const rev = get('reverse_search');

  const fallback = !!ai?.details?.fallback;
  const aiScore = ai && typeof ai.score === 'number' ? ai.score : undefined;
  const dedicated = aiScore !== undefined && !fallback ? aiScore : undefined;

  const c2paAi = c2pa?.finding === 'ai_generated';
  const metaAi = meta?.finding === 'ai_generated';
  const classifierFake = dedicated !== undefined && dedicated >= cfg.aiFake;
  const classifierSuspicious = dedicated !== undefined && dedicated >= cfg.aiSuspicious && dedicated < cfg.aiFake;
  const classifierReal = dedicated !== undefined && dedicated < cfg.aiSuspicious;
  const fallbackSuspicious = fallback && aiScore !== undefined && aiScore >= cfg.aiSuspicious;
  const manipulated = manip?.finding === 'manipulated';
  const c2paBroken = c2pa?.finding === 'suspicious';
  const metaSuspicious = meta?.finding === 'suspicious';
  const trustedCapture = c2pa?.finding === 'supports_real' && c2pa.strength === 'strong';
  // Valid credentials from a trusted signer, not declaring AI and not broken: supporting context, not proof of capture
  // (trusted signers such as editing tools can also sign edited or generated content).
  const trustedSigned = !trustedCapture && c2pa?.finding === 'neutral' && !!c2pa.details?.trusted;
  const signerName = [c2pa?.details?.signer?.commonName, c2pa?.details?.signer?.issuer].filter(Boolean).join(' / ');

  // Coverage cap: fewer independent checks → less certainty. Reverse search is context, so it does not count.
  const coverage = [c2pa, dedicated !== undefined ? ai : undefined, meta, manip].filter(Boolean).length;
  const cap = Math.min(cfg.maxConfidence, 55 + 10 * coverage);
  const clamp = (n: number) => Math.max(5, Math.min(cap, Math.round(n)));

  const reasons: string[] = [];
  let verdict: ImageVerdict;
  let confidence: number;

  if (c2paAi || metaAi || classifierFake) {
    verdict = 'likely_ai_generated';
    const bases: number[] = [];
    if (c2paAi) {
      bases.push(c2pa!.details?.trusted ? 92 : c2pa!.strength === 'strong' ? 85 : 70);
      reasons.push('Content Credentials embedded in the file declare it AI-generated.');
    }
    if (metaAi) {
      bases.push(80);
      reasons.push(`Metadata: ${meta!.summary}`);
    }
    if (classifierFake) {
      bases.push(dedicated! * 100);
      reasons.push(`The ${classifierName} scores it ${pct(dedicated!)} likely AI-generated (threshold ${pct(cfg.aiFake)}).`);
    }
    confidence = Math.max(...bases) + 5 * (bases.length - 1);
    if (classifierSuspicious) confidence += 3;
    if (classifierReal) {
      confidence -= 20;
      reasons.push(`Note: the classifier disagrees (${pct(dedicated!)}), so confidence is lowered.`);
    }
  } else if (classifierSuspicious || manipulated || c2paBroken || metaSuspicious || fallbackSuspicious) {
    verdict = 'suspicious';
    const bases: number[] = [];
    if (classifierSuspicious) {
      bases.push(50 + ((dedicated! - cfg.aiSuspicious) / Math.max(cfg.aiFake - cfg.aiSuspicious, 0.01)) * 30);
      reasons.push(`The ${classifierName} score (${pct(dedicated!)}) is in the uncertain range (${pct(cfg.aiSuspicious)}–${pct(cfg.aiFake)}).`);
    }
    if (manipulated) {
      bases.push(manip!.strength === 'strong' ? 75 : 60);
      reasons.push(`Manipulation detection: ${manip!.summary}`);
    }
    if (c2paBroken) {
      bases.push(65);
      reasons.push(`The ${noun} was changed after its Content Credentials were signed.`);
    }
    if (metaSuspicious) {
      bases.push(55);
      reasons.push(`Metadata: ${meta!.summary}`);
    }
    if (fallbackSuspicious) {
      bases.push(45);
      reasons.push(`Gemini's general visual estimate is ${pct(aiScore!)} AI-generated (no dedicated classifier configured, so this alone cannot mark it as fake).`);
    }
    confidence = Math.max(...bases) + 8 * (bases.length - 1);
    if (bases.length === 1 && fallbackSuspicious) confidence = Math.min(confidence, 55);
  } else if (classifierReal || trustedCapture) {
    // Positive support for a real capture: camera credentials, intact credentials from a trusted signer, camera metadata,
    // or a manipulation check that ran and found nothing
    const captureEvidence = trustedCapture || trustedSigned || meta?.finding === 'supports_real' || (!!manip && manip.finding !== 'manipulated');
    verdict = captureEvidence ? 'likely_real' : 'no_ai_detected';
    const bases: number[] = [];
    if (trustedCapture) {
      bases.push(90);
      reasons.push('Trusted Content Credentials record this as a camera capture, with no changes since signing.');
    }
    if (classifierReal) {
      // The classifier only rules out AI generation; without TruFor, edits to a real photo are unchecked
      bases.push(Math.min((1 - dedicated!) * 100, manip ? 90 : 75));
      reasons.push(`The ${classifierName} scores it ${pct(dedicated!)} likely AI-generated (below ${pct(cfg.aiSuspicious)}).`);
    }
    confidence = Math.max(...bases) + 5 * (bases.length - 1);
    if (manip) {
      confidence += 5;
      reasons.push('No localized manipulation detected.');
    } else {
      reasons.push(
        kind === 'video'
          ? 'No manipulation model runs on video, so edits or splices in a real video were not checked.'
          : 'Manipulation detection did not run, so edits to a real photo were not checked.'
      );
    }
    if (meta?.finding === 'supports_real') confidence += 3;
    if (!captureEvidence) {
      reasons.push(
        kind === 'video'
          ? 'Nothing confirms a real camera recording (no camera metadata or content credentials), so this only rules out AI generation.'
          : 'Nothing confirms a real camera photo (no camera metadata or content credentials), so this only rules out AI generation.'
      );
    }
    if (trustedSigned) {
      confidence += 5;
      reasons.push(`Trusted Content Credentials (${signerName || 'trusted signer'}) are intact: no changes since signing.`);
    }
  } else {
    verdict = 'inconclusive';
    confidence = 0;
    reasons.push(
      fallback
        ? 'Only Gemini\'s general visual estimate was available, and it found no strong sign of AI generation. Configure Hive or Sightengine for a calibrated check.'
        : 'Not enough signals ran to reach a verdict.'
    );
  }

  if (trustedSigned && verdict !== 'likely_real') {
    reasons.push(`Context: the ${noun} carries intact Content Credentials from a trusted signer (${signerName || 'unknown'}).`);
  }
  if (rev?.details?.pages?.length) {
    reasons.push(`Context: this ${kind === 'video' ? 'video frame' : 'image'} appears on ${rev.details.pages.length} other web page(s). Check whether it is being reused out of context.`);
  }

  return { verdict, confidence: verdict === 'inconclusive' ? 0 : clamp(confidence), reasons };
}
