import { backupAiConfigured, backupAiModel } from '../backupAi';
import { Router, Request, Response } from 'express';
import { extractClaimsWithAI, analyzeMediaForensics, getGeminiAI } from '../geminiService';
import { CURATED_SOURCES, SUPPORTED_LANGUAGES } from '../../src/data/knowledgeBase';
import { buildSourceIntelligence } from '../sourceUsage';
import { loadMedia } from '../mediaUtils';
import { VerificationResult, BotMessage, SourceClaimVerification, SourceClaimVerificationStatus } from '../../src/types';
import { factCheckConfigured } from '../webSearch';
import {
  normalizeHostname,
  extractFactCheckApiVerifications,
  dedupeVerifications,
} from '../sourceVerification';
import { extractNewsApiArticles, fetchTavilyArticles } from '../sourceArticles';
import {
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
import { guardChecks } from '../checkGuard';
import { asyncHandler } from '../asyncHandler';
import { databaseHealth } from '../db';
import { telegramStatus } from '../telegramBot';
import { persistResult, runVerification, applyMediaVerdict } from '../verification';
import { findSimilarPhoto, photoMatchFrom, rememberPhoto, photoRecordFromReport } from '../photoMemory';
import {
  withResultCache,
  cacheKey,
  cacheTtlMs,
  hashMedia,
  isCompleteForensics,
  resultCacheStats,
} from '../resultCache';

export const apiRouter = Router();

type InputType = VerificationResult['inputType'];
const INPUT_TYPES: InputType[] = ['text', 'url', 'image', 'video', 'social', 'audio'];
const isMediaType = (t: unknown) => t === 'image' || t === 'video' || t === 'audio';

// Shared with the Telegram bot (server/verification.ts); applyMediaVerdict re-exported for tests
export { applyMediaVerdict };

// Health check endpoint
apiRouter.get('/health', asyncHandler(async (req: Request, res: Response) => {
  const [database, resultCache] = await Promise.all([databaseHealth(), resultCacheStats()]);
  res.json({
    status: 'ok',
    service: 'TruthCheck Verification Engine',
    version: '2.5.0',
    timestamp: new Date().toISOString(),
    geminiConfigured: !!getGeminiAI(),
    backupAi: { configured: backupAiConfigured(), model: backupAiConfigured() ? backupAiModel() : null },
    database,
    resultCache,
    telegram: telegramStatus(),
  });
}));

// Languages endpoint
apiRouter.get('/languages', (req: Request, res: Response) => {
  res.json(SUPPORTED_LANGUAGES);
});

// Claim extraction endpoint
apiRouter.post('/claims/extract', optionalAuth, guardChecks, async (req: Request, res: Response) => {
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
// Text checks stay open; image, video and voice-note checks need sign-in and are rate limited (they call paid APIs)
apiRouter.post('/verify', optionalAuth, guardMedia((req) => isMediaType(req.body?.inputType)), guardChecks, async (req: AuthenticatedRequest, res: Response) => {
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
    await persistResult(result, req.user?.userId);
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
  apiRouter.post(route.path, optionalAuth, guardMedia(() => isMediaRoute), guardChecks, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const content = req.body[route.field];
      if (!content || typeof content !== 'string') return res.status(400).json({ error: `${route.field} is required` });
      const { result, cached } = await runVerification(content, route.type, req.body.language || 'en', req.body.claimContext, {
        fresh: req.body.fresh === true,
      });
      if (cached) refundMediaSlotFor(req);
      await persistResult(result, req.user?.userId);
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
    if (out.hit) return res.json({ ...out.value, cachedFrom: out.cachedAt });
    // Recycled photo: this picture matches one an earlier check flagged
    const report = out.value;
    const hit = type === 'image' ? await findSimilarPhoto(report.fingerprints) : null;
    if (hit) report.photoMatch = await photoMatchFrom(hit);
    await rememberPhoto(photoRecordFromReport(report));
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: 'Media forensics failed', details: err.message });
  }
});

// Social post single scan
apiRouter.post('/social/scan', optionalAuth, guardChecks, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { postText, platform, language } = req.body;
    if (!postText || typeof postText !== 'string') return res.status(400).json({ error: 'Post text is required' });
    const { result } = await runVerification(postText, 'social', language || 'en', undefined, { fresh: req.body.fresh === true });
    await persistResult(result, req.user?.userId);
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
apiRouter.get('/history', optionalAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  const history = await getVerifications(50, req.user?.userId);
  res.json({
    total: history.length,
    history,
  });
}));

apiRouter.get('/analysis/:id', optionalAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  // Same 404 for "missing" and "not yours" so private IDs can't be probed
  const item = (await canUserAccessVerification(req.params.id, req.user?.userId)) ? await getVerificationById(req.params.id) : null;
  if (!item) {
    return res.status(404).json({ error: 'Analysis record not found' });
  }
  res.json(item);
}));

apiRouter.delete('/history/:id', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  const owner = await getVerificationOwner(req.params.id);
  if (owner === undefined) {
    return res.status(404).json({ error: 'Record not found to delete' });
  }
  if (owner !== req.user!.userId) {
    return res.status(403).json({ error: 'You can only delete your own analyses.' });
  }
  await deleteVerificationById(req.params.id);
  res.json({ success: true, message: 'Record removed successfully.' });
}));

apiRouter.delete('/history', requireAuth, asyncHandler<AuthenticatedRequest>(async (req, res) => {
  await clearAllVerifications(req.user!.userId);
  res.json({ success: true, message: 'All analysis history securely purged.' });
}));

// Platform-wide dashboard counts (aggregates only; no claim text or user data leaves the server)
apiRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getVerificationStats());
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to compute statistics', details: err.message });
  }
});

// Source Intelligence Endpoints
// Curated profiles hold checkable facts only; usage numbers are aggregated from real verifications.
// Responses carry counts per domain, never claim text or user data.
async function sourceIntelligence() {
  return buildSourceIntelligence(await getRealVerificationResults());
}

apiRouter.get('/sources', (req: Request, res: Response) => {
  res.json(CURATED_SOURCES);
});

apiRouter.get('/sources/usage', async (req: Request, res: Response) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await sourceIntelligence());
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to compute source usage', details: err.message });
  }
});

async function findSourceEntry(idOrDomain: string) {
  const domain = normalizeHostname(idOrDomain);
  return (await sourceIntelligence()).find((s) => s.id === idOrDomain || (domain !== null && s.domain === domain));
}

apiRouter.get('/sources/:id', asyncHandler(async (req: Request, res: Response) => {
  const source = await findSourceEntry(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }
  res.json(source);
}));

apiRouter.get('/sources/:id/metrics', asyncHandler(async (req: Request, res: Response) => {
  const source = await findSourceEntry(req.params.id);
  if (!source) {
    return res.status(404).json({ error: 'Source not found' });
  }
  res.set('Cache-Control', 'no-store');
  res.json({ publisher: source.publisher, domain: source.domain, curated: source.curated, usage: source.usage });
}));

// WhatsApp / Telegram verification bot endpoint
apiRouter.post('/bot/message', optionalAuth, guardMedia((req) => !!req.body?.mediaUrl), guardChecks, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { text, mediaType, mediaUrl, language } = req.body;
    if (!text && !mediaUrl) return res.status(400).json({ error: 'Message text or media is required' });

    const fresh = req.body.fresh === true;
    let outcome: { result: VerificationResult; cached: boolean };
    if (mediaUrl) {
      const kind = mediaType === 'video' ? 'video' : mediaType === 'audio' || mediaType === 'voice' ? 'audio' : 'image';
      outcome = await runVerification(mediaUrl, kind, language || 'en', text, { fresh });
    } else {
      const isLink = /^https?:\/\/\S+$/i.test(String(text).trim());
      outcome = await runVerification(String(text), isLink ? 'url' : 'social', language || 'en', undefined, { fresh });
    }
    const result = outcome.result;
    if (outcome.cached) refundMediaSlotFor(req);
    await persistResult(result, req.user?.userId);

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
// Only real articles are returned: NewsAPI first, then a Tavily news search of the site. When none are available the response says why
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
    const tavilyKey = process.env.TAVILY_API_KEY?.trim();
    if (!apiKey && !tavilyKey) {
      return res.json({
        success: true,
        articles: [],
        source: 'none',
        status: 'not_configured',
        message: 'Live article feed is not configured (set NEWS_API_KEY or TAVILY_API_KEY).',
      });
    }

    // 1) NewsAPI. It does not index many Indian publishers, so an empty answer falls through to Tavily.
    let newsApiFailed = false;
    if (apiKey) {
      try {
        const params = new URLSearchParams({ domains: cleanDomain, pageSize: String(limit), sortBy: 'publishedAt', language: 'en', apiKey });
        const fetchRes = await fetch(`https://newsapi.org/v2/everything?${params.toString()}`, { signal: AbortSignal.timeout(10_000) });
        const data = await fetchRes.json().catch(() => null);
        if (!fetchRes.ok || data?.status === 'error') {
          throw new Error(data?.message || `NewsAPI responded with HTTP ${fetchRes.status}`);
        }
        const articles = extractNewsApiArticles(data?.articles, cleanDomain).slice(0, limit);
        if (articles.length) return res.json({ success: true, articles, source: 'newsapi_live', status: 'ok' });
      } catch (apiErr: any) {
        newsApiFailed = true;
        console.warn('[NewsAPI] request failed:', apiErr?.message || apiErr);
      }
    }

    // 2) Tavily news search limited to this site (last 30 days)
    let tavilyFailed = false;
    if (tavilyKey) {
      try {
        const articles = await fetchTavilyArticles(cleanDomain, limit, tavilyKey);
        if (articles.length) return res.json({ success: true, articles, source: 'tavily_news', status: 'ok' });
      } catch (err: any) {
        tavilyFailed = true;
        console.warn('[Articles] Tavily news search failed:', err?.message || err);
      }
    }

    // Every configured feed failed to answer: say so instead of showing placeholders
    if ((!apiKey || newsApiFailed) && (!tavilyKey || tavilyFailed)) {
      return res.status(502).json({
        success: false,
        articles: [],
        source: apiKey ? 'newsapi_live' : 'tavily_news',
        status: 'unavailable',
        message: 'The live article feed could not be reached. No articles are shown rather than placeholders.',
      });
    }
    res.json({
      success: true,
      articles: [],
      source: tavilyKey ? 'tavily_news' : 'newsapi_live',
      status: 'no_results',
      message: `No articles from ${cleanDomain} in the last 30 days were found. News feeds do not index every publisher, so this does not mean the source published nothing.`,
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
