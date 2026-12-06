import { Router, Request, Response } from 'express';
import { extractClaimsWithAI, verifyWithRAGAndGemini, analyzeMediaForensics, getGeminiAI, readImageText, isTextImage } from '../geminiService';
import { CURATED_SOURCES, SUPPORTED_LANGUAGES } from '../../src/data/knowledgeBase';
import { buildSourceIntelligence } from '../sourceUsage';
import { loadMedia } from '../mediaUtils';
import { VerificationResult, MediaForensicsReport, BotMessage, SourceClaimVerification, SourceClaimVerificationStatus } from '../../src/types';
import { factCheckConfigured } from '../webSearch';
import {
  normalizeHostname,
  extractFactCheckApiVerifications,
  dedupeVerifications,
} from '../sourceVerification';
import { extractNewsApiArticles } from '../sourceArticles';
import {
  saveVerification,
  getVerifications,
  getVerificationById,
  getVerificationOwner,
  canUserAccessVerification,
  deleteVerificationById,
  clearAllVerifications,
  getVerificationStats,
  getRealVerificationResults,
} from '../db';
import { optionalAuth, requireAuth, AuthenticatedRequest } from './auth';
import { guardMedia, refundMediaSlotFor } from '../mediaGuard';
import {
  withResultCache,
  cacheKey,
  cacheTtlMs,
  normalizeForCache,
  hashMedia,
  isCompleteVerification,
  isCompleteForensics,
  asReusedVerification,
  resultCacheStats,
} from '../resultCache';

export const apiRouter = Router();

type InputType = VerificationResult['inputType'];
const INPUT_TYPES: InputType[] = ['text', 'url', 'image', 'video', 'social'];

function persistResult(result: VerificationResult, userId?: string | null) {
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
  saveVerification({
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
async function runVerification(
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
      // Forensics start right away; the claim check waits for the image's text to be read (it searches for that claim)
      const forensicsJob = analyzeMediaForensics(content, type, media);
      const imageText = type === 'image' ? await readImageText(media) : null;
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
    if (!media) return { result: await analyse(), cached: false };
    // Same file bytes = same media, whatever its name or URL
    const out = await withResultCache({
      kind: `verify-${type}`,
      key: cacheKey(['verify', type, language, ctxKey, hashMedia(media.buffer)]),
      ttlMs: cacheTtlMs('media'),
      fresh: opts.fresh,
      compute: analyse,
      cacheable: isCompleteVerification,
    });
    if (!out.hit) return { result: out.value, cached: false };
    const reused = asReusedVerification(out.value, out.cachedAt);
    // The same file may have come from a different URL: show this request's input
    const display = content.trim().startsWith('data:') ? `[Uploaded ${type}]` : content.trim();
    reused.inputContent = ctx ? `${display} — ${ctx}` : display;
    return { result: reused, cached: true };
  }

  const out = await withResultCache({
    kind: `verify-${type}`,
    key: cacheKey(['verify', type, language, ctxKey, normalizeForCache(content, type)]),
    ttlMs: cacheTtlMs('text'),
    fresh: opts.fresh,
    compute: () => verifyWithRAGAndGemini(content, type, language, { claimContext: ctx || undefined }),
    cacheable: isCompleteVerification,
  });
  return out.hit ? { result: asReusedVerification(out.value, out.cachedAt), cached: true } : { result: out.value, cached: false };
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
    if (pipeline?.verdict === 'likely_real') {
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

// Health check endpoint
apiRouter.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'TruthCheck Verification Engine',
    version: '2.5.0',
    timestamp: new Date().toISOString(),
    geminiConfigured: !!getGeminiAI(),
    resultCache: resultCacheStats(),
  });
});

// Languages endpoint
apiRouter.get('/languages', (req: Request, res: Response) => {
  res.json(SUPPORTED_LANGUAGES);
});

// Claim extraction endpoint
apiRouter.post('/claims/extract', async (req: Request, res: Response) => {
  try {
    const { text, language } = req.body;
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Valid text payload is required.' });
    }
    const claims = await extractClaimsWithAI(text, language || 'en');
    res.json({ claims });
  } catch (err: any) {
    res.status(500).json({ error: 'Claim extraction failed', details: err.message });
  }
});

// Universal verification endpoint
// Text checks stay open; image/video checks need sign-in and are rate limited (they call paid APIs)
apiRouter.post('/verify', optionalAuth, guardMedia((req) => req.body?.inputType === 'image' || req.body?.inputType === 'video'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { content, inputType, language, claimContext } = req.body;
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ error: 'Input content is required.' });
    }
    const type: InputType = INPUT_TYPES.includes(inputType) ? inputType : 'text';
    if (type === 'url' && !/^https?:\/\//i.test(content.trim())) {
      return res.status(400).json({ error: 'Please enter a full URL starting with http:// or https://' });
    }

    const { result, cached } = await runVerification(content, type, language || 'en', typeof claimContext === 'string' ? claimContext : undefined, {
      fresh: req.body.fresh === true,
    });
    if (cached) refundMediaSlotFor(req); // reused result: no paid API was called
    persistResult(result, req.user?.userId);
    res.json(result);
  } catch (err: any) {
    console.error('[Verify] failed:', err);
    res.status(500).json({ error: 'Verification failed', details: err.message });
  }
});

// Type-specific aliases kept for API compatibility
const aliasRoutes: Array<{ path: string; type: InputType; field: string }> = [
  { path: '/analyze/text', type: 'text', field: 'text' },
  { path: '/analyze/url', type: 'url', field: 'url' },
  { path: '/analyze/image', type: 'image', field: 'imageUrl' },
  { path: '/analyze/video', type: 'video', field: 'videoUrl' },
];
for (const route of aliasRoutes) {
  const isMediaRoute = route.type === 'image' || route.type === 'video';
  apiRouter.post(route.path, optionalAuth, guardMedia(() => isMediaRoute), async (req: AuthenticatedRequest, res: Response) => {
    try {
      const content = req.body[route.field];
      if (!content || typeof content !== 'string') return res.status(400).json({ error: `${route.field} is required` });
      const { result, cached } = await runVerification(content, route.type, req.body.language || 'en', req.body.claimContext, {
        fresh: req.body.fresh === true,
      });
      if (cached) refundMediaSlotFor(req);
      persistResult(result, req.user?.userId);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: `${route.type} analysis failed`, details: err.message });
    }
  });
}

// Media forensics dedicated endpoint
apiRouter.post('/media/forensics', guardMedia(), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { mediaUrl, mediaType } = req.body;
    if (!mediaUrl || typeof mediaUrl !== 'string') return res.status(400).json({ error: 'Media URL or uploaded file is required' });
    const type = mediaType === 'video' ? 'video' : 'image';
    const media = await loadMedia(mediaUrl.trim());
    if (!media) return res.json(await analyzeMediaForensics(mediaUrl.trim(), type, null));
    const out = await withResultCache({
      kind: `forensics-${type}`,
      key: cacheKey(['forensics', type, hashMedia(media.buffer)]),
      ttlMs: cacheTtlMs('media'),
      fresh: req.body.fresh === true,
      compute: () => analyzeMediaForensics(mediaUrl.trim(), type, media),
      cacheable: isCompleteForensics,
    });
    if (out.hit) refundMediaSlotFor(req);
    res.json(out.hit ? { ...out.value, cachedFrom: out.cachedAt } : out.value);
  } catch (err: any) {
    res.status(500).json({ error: 'Media forensics failed', details: err.message });
  }
});

// Social post single scan
apiRouter.post('/social/scan', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { postText, platform, language } = req.body;
    if (!postText || typeof postText !== 'string') return res.status(400).json({ error: 'Post text is required' });
    const { result } = await runVerification(postText, 'social', language || 'en', undefined, { fresh: req.body.fresh === true });
    persistResult(result, req.user?.userId);
    res.json({
      platform: platform || 'Web',
      badge: result.verdict,
      confidence: result.confidence,
      result,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Social scan failed', details: err.message });
  }
});

// History endpoints backed by SQLite (scoped to the signed-in user)
apiRouter.get('/history', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  const history = getVerifications(50, req.user?.userId);
  res.json({
    total: history.length,
    history,
  });
});

apiRouter.get('/analysis/:id', optionalAuth, (req: AuthenticatedRequest, res: Response) => {
  // Same 404 for "missing" and "not yours" so private IDs can't be probed
  const item = canUserAccessVerification(req.params.id, req.user?.userId) ? getVerificationById(req.params.id) : null;
  if (!item) {
    return res.status(404).json({ error: 'Analysis record not found' });
  }
  res.json(item);
});

apiRouter.delete('/history/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const owner = getVerificationOwner(req.params.id);
  if (owner === undefined) {
    return res.status(404).json({ error: 'Record not found to delete' });
  }
  if (owner !== req.user!.userId) {
    return res.status(403).json({ error: 'You can only delete your own analyses.' });
  }
  deleteVerificationById(req.params.id);
  res.json({ success: true, message: 'Record removed successfully.' });
});

apiRouter.delete('/history', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  clearAllVerifications(req.user!.userId);
  res.json({ success: true, message: 'All analysis history securely purged.' });
});

// Platform-wide dashboard counts (aggregates only; no claim text or user data leaves the server)
apiRouter.get('/stats', (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(getVerificationStats());
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to compute statistics', details: err.message });
  }
});

// Source Intelligence Endpoints
// Curated profiles hold checkable facts only; usage numbers are aggregated from real verifications.
// Responses carry counts per domain, never claim text or user data.
function sourceIntelligence() {
  return buildSourceIntelligence(getRealVerificationResults());
}

apiRouter.get('/sources', (req: Request, res: Response) => {
  res.json(CURATED_SOURCES);
});

apiRouter.get('/sources/usage', (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(sourceIntelligence());
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to compute source usage', details: err.message });
  }
});

function findSourceEntry(idOrDomain: string) {
  const domain = normalizeHostname(idOrDomain);
  return sourceIntelligence().find((s) => s.id === idOrDomain || (domain !== null && s.domain === domain));
}

apiRouter.get('/sources/:id', (req: Request, res: Response) => {
  const source = findSourceEntry(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }
  res.json(source);
});

apiRouter.get('/sources/:id/metrics', (req: Request, res: Response) => {
  const source = findSourceEntry(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }
  res.set('Cache-Control', 'no-store');
  res.json({ publisher: source.publisher, domain: source.domain, curated: source.curated, usage: source.usage });
});

// WhatsApp / Telegram verification bot endpoint
apiRouter.post('/bot/message', optionalAuth, guardMedia((req) => !!req.body?.mediaUrl), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { text, mediaType, mediaUrl, language } = req.body;
    if (!text && !mediaUrl) return res.status(400).json({ error: 'Message text or media is required' });

    const fresh = req.body.fresh === true;
    let outcome: { result: VerificationResult; cached: boolean };
    if (mediaUrl) {
      outcome = await runVerification(mediaUrl, mediaType === 'video' ? 'video' : 'image', language || 'en', text, { fresh });
    } else {
      const isLink = /^https?:\/\/\S+$/i.test(String(text).trim());
      outcome = await runVerification(String(text), isLink ? 'url' : 'social', language || 'en', undefined, { fresh });
    }
    const result = outcome.result;
    if (outcome.cached) refundMediaSlotFor(req);
    persistResult(result, req.user?.userId);

    const verdictEmoji =
      result.verdict === 'LIKELY TRUE'
        ? '✅'
        : result.verdict === 'LIKELY FALSE'
        ? '❌'
        : result.verdict === 'MISLEADING'
        ? '⚠️'
        : result.verdict === 'SATIRE'
        ? '🎭'
        : result.verdict === 'OPINION'
        ? '💬'
        : '🔍';

    const botResponse: BotMessage = {
      id: `bot-msg-${Date.now()}`,
      sender: 'bot',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'delivered',
      verificationCard: {
        verdict: result.verdict,
        confidence: result.confidence,
        claim: result.claim,
        why: result.summary,
        sources: result.sources.slice(0, 3).map((s) => ({
          title: s.title,
          publisher: s.publisher,
          url: s.url,
        })),
        fullAnalysisId: result.id,
      },
    };

    res.json({
      response: botResponse,
      fullAnalysis: result,
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Bot verification failed', details: err.message });
  }
});

// ====================== Real-Time Sources Intelligence Endpoints ======================

// 1. Recent Articles by Source Domain
// Only real articles from NewsAPI are returned. When none are available the response says why
// (status) instead of substituting generated headlines, dates or images.
apiRouter.get('/sources/:domain/articles', async (req: Request, res: Response) => {
  try {
    const cleanDomain = normalizeHostname(req.params.domain);
    if (!cleanDomain) {
      return res.status(400).json({ success: false, articles: [], status: 'invalid_domain', message: 'A valid domain (e.g. reuters.com) is required.' });
    }
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 12, 1), 100);
    res.set('Cache-Control', 'no-store');

    const apiKey = process.env.NEWS_API_KEY?.trim();
    if (!apiKey) {
      return res.json({
        success: true,
        articles: [],
        source: 'none',
        status: 'not_configured',
        message: 'Live article feed is not configured (NEWS_API_KEY missing).',
      });
    }

    let data: any;
    try {
      const params = new URLSearchParams({
        domains: cleanDomain,
        pageSize: String(limit),
        sortBy: 'publishedAt',
        language: 'en',
        apiKey,
      });
      const fetchRes = await fetch(`https://newsapi.org/v2/everything?${params.toString()}`);
      data = await fetchRes.json().catch(() => null);
      if (!fetchRes.ok || data?.status === 'error') {
        throw new Error(data?.message || `NewsAPI responded with HTTP ${fetchRes.status}`);
      }
    } catch (apiErr: any) {
      console.warn('[NewsAPI] request failed:', apiErr?.message || apiErr);
      return res.status(502).json({
        success: false,
        articles: [],
        source: 'newsapi_live',
        status: 'unavailable',
        message: 'The live article feed could not be reached. No articles are shown rather than placeholders.',
      });
    }

    const articles = extractNewsApiArticles(data?.articles, cleanDomain).slice(0, limit);
    res.json({
      success: true,
      articles,
      source: 'newsapi_live',
      status: articles.length > 0 ? 'ok' : 'no_results',
      ...(articles.length === 0 && {
        message: `NewsAPI has no recent articles for ${cleanDomain}. NewsAPI does not index every publisher, so this does not mean the source published nothing.`,
      }),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Failed to fetch articles', error: err.message });
  }
});

// 2. Has this source verified the claim? (Google Fact Check Tools API + Grounded Database)
apiRouter.get('/claims/verify-by-source', async (req: Request, res: Response) => {
  try {
    const { claim, domain } = req.query;

    if (!claim || !domain) {
      return res.status(400).json({ success: false, message: 'Both claim and domain query parameters are required.' });
    }

    const claimStr = String(claim).trim();
    const domainStr = normalizeHostname(String(domain));
    if (!claimStr || !domainStr) {
      return res.status(400).json({ success: false, message: 'A non-empty claim and a valid domain (e.g. snopes.com) are required.' });
    }
    // Needs its own key: a Gemini / AI Studio key is rejected by this API (401), so there is no fallback to it.
    const apiKey = factCheckConfigured() ? process.env.GOOGLE_FACTCHECK_KEY!.trim() : '';

    let apiVerifications: SourceClaimVerification[] = [];
    // Tells the UI whether "not verified" means "searched, nothing found" or "could not search at all".
    let status: SourceClaimVerificationStatus = 'not_configured';
    let message: string | undefined = 'Published fact-checks cannot be searched: Google Fact Check Tools is not configured on this server.';

    if (apiKey) {
      try {
        const params = new URLSearchParams({ query: claimStr, key: apiKey });
        const response = await fetch(`https://factchecktools.googleapis.com/v1alpha1/claims:search?${params}`, {
          signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          const data = await response.json();
          // Keep only reviews whose article URL is hosted on the requested domain
          apiVerifications = extractFactCheckApiVerifications(data.claims, domainStr);
          status = 'checked';
          message = undefined;
        } else {
          console.warn(`[Google FactCheck API] HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
          status = 'failed';
          message =
            response.status === 401 || response.status === 403
              ? 'The fact-check search was refused: the server\'s Google Fact Check key is invalid or the API is not enabled for it.'
              : `The fact-check search failed (HTTP ${response.status}). Try again later.`;
        }
      } catch (googleErr: any) {
        console.warn('[Google FactCheck API warning]:', googleErr?.message || googleErr);
        status = 'failed';
        message = 'The fact-check search could not be reached. Try again later.';
      }
    }

    // Only published fact-checks count. TruthCheck's own AI answers are never reported as a publisher's verification.
    const uniqueVerifications = dedupeVerifications(apiVerifications);

    res.set('Cache-Control', 'no-store');
    res.json({
      success: true,
      hasVerified: uniqueVerifications.length > 0,
      sourceDomain: domainStr,
      claim: claimStr,
      verifications: uniqueVerifications,
      status,
      ...(message ? { message } : {}),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Verification by source failed', error: err.message });
  }
});
