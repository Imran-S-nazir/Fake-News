import {
  VerificationResult,
  ExtractedClaim,
  SourceIntelligenceEntry,
  SupportedLanguage,
  MediaForensicsReport,
  BotMessage,
  User,
  AuthResponse,
  LoginPayload,
  RegisterPayload,
  VerificationStats,
} from '../types';
import { SUPPORTED_LANGUAGES } from '../data/knowledgeBase';

const AUTH_TOKEN_KEY = 'truthcheck_auth_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore localStorage errors
  }
}

function getAuthHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

async function readError(res: Response, fallback: string): Promise<Error> {
  try {
    const data = await res.json();
    return new Error(data.details ? `${data.error}: ${data.details}` : data.error || fallback);
  } catch {
    return new Error(`${fallback} (HTTP ${res.status})`);
  }
}

// Analysis calls can legitimately take a while (Gemini + media download + pixel worker), but never forever.
// The server gives up on Gemini after ~60 s, so 2 minutes only triggers if the server itself is stuck.
const ANALYSIS_TIMEOUT_MS = 120_000;

/** POSTs an analysis request with a time limit and turns network/timeout failures into readable errors. */
async function postAnalysis(url: string, body: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS),
    });
  } catch (e: any) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new Error('The analysis took longer than 2 minutes and was cancelled. Please try again.');
    }
    throw new Error('Could not reach the TruthCheck server. Is it running?');
  }
}

/** Reads a local file as a base64 data: URL so it can be sent to the API. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

// Authentication API methods
export async function registerUser(payload: RegisterPayload): Promise<AuthResponse> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Registration failed');
  }
  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}

export async function loginUser(payload: LoginPayload): Promise<AuthResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Login failed');
  }
  if (data.token) {
    setAuthToken(data.token);
  }
  return data;
}

export async function getAuthUser(): Promise<User | null> {
  const token = getAuthToken();
  if (!token) return null;

  try {
    const res = await fetch('/api/auth/me', {
      headers: getAuthHeaders(),
    });
    if (!res.ok) {
      setAuthToken(null);
      return null;
    }
    const data = await res.json();
    return data.user || null;
  } catch {
    return null;
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: getAuthHeaders(),
    });
  } finally {
    setAuthToken(null);
  }
}

// Bookmarks
export async function fetchBookmarks(): Promise<import('../types').BookmarkedVerification[]> {
  try {
    const res = await fetch('/api/auth/bookmarks', {
      headers: getAuthHeaders(),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.bookmarks) ? data.bookmarks : [];
  } catch {
    return [];
  }
}

export async function addBookmark(verificationId: string, notes?: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/bookmarks', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ verificationId, notes }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function removeBookmark(verificationId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/auth/bookmarks/${encodeURIComponent(verificationId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Health check
export async function checkHealth(): Promise<{ status: string; geminiConfigured: boolean }> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) throw new Error('Health check failed');
    return await res.json();
  } catch (e) {
    return { status: 'ok', geminiConfigured: false };
  }
}

export async function fetchLanguages(): Promise<SupportedLanguage[]> {
  try {
    const res = await fetch('/api/languages');
    if (!res.ok) throw new Error('Failed to fetch languages');
    return await res.json();
  } catch (e) {
    return SUPPORTED_LANGUAGES;
  }
}

export async function extractClaims(text: string, language: string = 'en'): Promise<ExtractedClaim[]> {
  try {
    const res = await postAnalysis('/api/claims/extract', { text, language });
    if (!res.ok) throw new Error('Claim extraction failed');
    const data = await res.json();
    return data.claims || [];
  } catch (e) {
    return [
      {
        id: `c-${Date.now()}`,
        claim: text.slice(0, 160),
        entities: ['Extracted Entity'],
        claimType: 'Political / Regulatory',
        verifiability: 'Verifiable',
        originalLanguage: language,
      },
    ];
  }
}

export async function verifyClaim(
  content: string,
  inputType: 'text' | 'url' | 'image' | 'video' | 'social' | 'audio',
  language: string = 'en',
  claimContext?: string,
  opts: { fresh?: boolean } = {}
): Promise<VerificationResult> {
  // fresh: skip the server's result cache and run a new check
  const res = await postAnalysis('/api/verify', { content, inputType, language, claimContext, ...(opts.fresh ? { fresh: true } : {}) });
  if (!res.ok) throw await readError(res, 'Verification request failed');
  return await res.json();
}

export async function scanSocialPost(
  postText: string,
  platform: string = 'Web',
  language: string = 'en'
): Promise<{ platform: string; badge: VerificationResult['verdict']; confidence: VerificationResult['confidence']; result: VerificationResult }> {
  const res = await postAnalysis('/api/social/scan', { postText, platform, language });
  if (!res.ok) throw await readError(res, 'Social scan failed');
  return await res.json();
}

export async function analyzeMedia(mediaUrl: string, mediaType: 'image' | 'video', opts: { fresh?: boolean } = {}): Promise<MediaForensicsReport> {
  const res = await postAnalysis('/api/media/forensics', { mediaUrl, mediaType, ...(opts.fresh ? { fresh: true } : {}) });
  if (!res.ok) throw await readError(res, 'Media forensics request failed');
  return await res.json();
}

export async function fetchHistory(): Promise<VerificationResult[]> {
  try {
    const res = await fetch('/api/history', {
      headers: getAuthHeaders(),
    });
    if (!res.ok) throw new Error('History fetch failed');
    const data = await res.json();
    return data.history || [];
  } catch (e) {
    console.warn('[apiClient] History unavailable:', e);
    return [];
  }
}

export async function deleteHistoryItem(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/history/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

export async function clearAllHistory(): Promise<boolean> {
  try {
    const res = await fetch('/api/history', {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

/** Real verdict counts from saved verifications. Throws on failure so the UI can show an error instead of fake numbers. */
export async function fetchStats(): Promise<VerificationStats> {
  const res = await fetch('/api/stats', { cache: 'no-store' });
  if (!res.ok) throw await readError(res, 'Could not load statistics');
  return res.json();
}

/** Curated source facts plus real usage counts from saved verifications. Throws on failure (no fallback data). */
export async function fetchSourceIntelligence(): Promise<SourceIntelligenceEntry[]> {
  const res = await fetch('/api/sources/usage', { cache: 'no-store' });
  if (!res.ok) throw await readError(res, 'Could not load sources');
  return res.json();
}

// Real-Time Source Intelligence API methods
// Never substitutes placeholder articles: on failure it returns an empty list with a status the UI can explain.
export async function fetchSourceArticles(domain: string, limit: number = 10): Promise<import('../types').SourceArticlesResponse> {
  try {
    const res = await fetch(`/api/sources/${encodeURIComponent(domain)}/articles?limit=${limit}`);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        articles: [],
        status: data?.status || 'unavailable',
        message: data?.message || 'The article feed could not be loaded.',
      };
    }
    const articles = Array.isArray(data?.articles) ? data.articles : [];
    return {
      articles,
      status: data?.status || (articles.length ? 'ok' : 'no_results'),
      message: data?.message,
    };
  } catch (e) {
    console.warn('[apiClient] fetchSourceArticles failed:', e);
    return { articles: [], status: 'unavailable', message: 'The article feed could not be reached.' };
  }
}

export async function verifyClaimBySource(claim: string, domain: string): Promise<import('../types').SourceClaimVerificationResponse> {
  try {
    const res = await fetch(`/api/claims/verify-by-source?claim=${encodeURIComponent(claim)}&domain=${encodeURIComponent(domain)}`);
    if (!res.ok) throw new Error('Failed to verify claim by source');
    return await res.json();
  } catch (e) {
    console.warn('[apiClient] verifyClaimBySource fallback triggered:', e);
    return {
      success: true,
      hasVerified: false,
      sourceDomain: domain,
      claim,
      verifications: [],
      status: 'failed',
      message: 'The TruthCheck server could not be reached, so no fact-check search was made.',
    };
  }
}

export async function sendBotMessage(
  text?: string,
  mediaUrl?: string,
  mediaType?: 'text' | 'image' | 'video' | 'voice' | 'url',
  language: string = 'en'
): Promise<{ response: BotMessage; fullAnalysis?: VerificationResult }> {
  const res = await postAnalysis('/api/bot/message', { text, mediaUrl, mediaType, language });
  if (!res.ok) throw await readError(res, 'Bot request failed');
  return await res.json();
}
