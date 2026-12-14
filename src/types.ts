export type Verdict =
  | 'LIKELY TRUE'
  | 'LIKELY FALSE'
  | 'MISLEADING'
  | 'PARTIALLY TRUE'
  | 'UNVERIFIED'
  | 'OPINION'
  | 'SATIRE'
  | 'MANIPULATED MEDIA';

export type Confidence = 'LOW' | 'MEDIUM' | 'HIGH';

export type ClaimType =
  | 'Political / Regulatory'
  | 'Scientific / Medical'
  | 'Economic / Financial'
  | 'Digital / Social Media'
  | 'Digital / Media'
  | 'Disaster & Emergency'
  | 'Historical'
  | 'Opinion / Editorial';

export type Verifiability = 'Verifiable' | 'Partially Verifiable' | 'Subjective / Unverifiable';

export interface ExtractedClaim {
  id: string;
  claim: string;
  entities: string[];
  dateContext?: string;
  claimType: ClaimType;
  verifiability: Verifiability;
  originalLanguage?: string;
}

export type EvidenceStance = 'SUPPORTING' | 'CONTRADICTING' | 'CONTEXT' | 'NEUTRAL';

export type SourceTier =
  | 'TIER_1_PRIMARY' // Government gazette, official institution, peer-reviewed scientific paper
  | 'TIER_2_REPUTABLE_FACTCHECK' // Reuters, AP, AFP, Snopes, PIB Fact Check
  | 'TIER_3_SECONDARY' // Major news outlets, syndicated reporting
  | 'TIER_4_UNVERIFIED'; // Social post, unverified blog

export interface EvidenceItem {
  id: string;
  title: string;
  publisher: string;
  url: string;
  publishedDate?: string;
  finding: string;
  stance: EvidenceStance;
  sourceTier: SourceTier;
  credibilityScore: number; // 0 - 100
  /** Set by code when the URL belongs to a known fact-checking organisation (server/factCheckers.ts). */
  factChecker?: string;
  /** 'IN' for Indian fact-checkers. */
  factCheckerRegion?: 'IN' | 'global';
  /** 'official' for government sources (PIB): official statements, not independent fact-checks. */
  factCheckerKind?: 'official';
}

export interface SourceAssessment {
  publisher: string;
  domain?: string;
  quality: 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
  reason: string;
  biasRating?: string;
  factCheckingHistory?: string;
  ownership?: string;
}

/** A saved verification as returned by GET /api/auth/bookmarks. */
export interface BookmarkedVerification extends VerificationResult {
  bookmarkId: string;
  bookmarkedAt: string;
  notes?: string;
}

export interface SourceArticle {
  title: string;
  description: string;
  url: string;
  publishedAt?: string;
  source: string;
  image?: string;
}

/** Why the article list is what it is; the UI must never present placeholders as live articles. */
export type SourceArticlesStatus = 'ok' | 'no_results' | 'not_configured' | 'unavailable' | 'invalid_domain';

export interface SourceArticlesResponse {
  articles: SourceArticle[];
  status: SourceArticlesStatus;
  message?: string;
}

/** Verdict buckets shown on the Source Intelligence dashboard. */
export interface VerdictBreakdown {
  verified: number;
  false: number;
  misleading: number;
  unverified: number;
}

/** Platform-wide counts computed from saved verifications (counts only, no claim content). */
export interface VerificationStats {
  totals: VerdictBreakdown & { total: number };
  /** Last six calendar months (UTC), oldest first; months with no checks are zero-filled. */
  monthly: Array<VerdictBreakdown & { month: string; label: string }>;
}

export interface SourceClaimVerification {
  title: string;
  rating: string;
  url: string;
  publisher: string;
  date?: string;
  claimant?: string;
}

/** checked = the fact-check search ran; not_configured / failed = it could not run, so "not verified" means "unknown". */
export type SourceClaimVerificationStatus = 'checked' | 'not_configured' | 'failed';

export interface SourceClaimVerificationResponse {
  success?: boolean;
  hasVerified: boolean;
  status?: SourceClaimVerificationStatus;
  /** Why the search could not run (shown to the user). */
  message?: string;
  verifications: SourceClaimVerification[];
  sourceDomain: string;
  claim: string;
}

export interface VideoFrameAnomaly {
  frameIndex: number;
  timestamp: string;
  anomalyScore: number; // 0 - 100
  note: string;
  previewColor?: string;
}

/**
 * Single-image noise-level analysis (wavelet noise residual). It only measures how strong the image's noise is;
 * nothing is matched against a camera (this is not PRNU camera fingerprinting).
 */
export interface NoiseLevelAnalysis {
  noiseBand: 'flat' | 'typical' | 'strong';
  status: string;
  noiseVariance: number; // variance of the wavelet noise residual
  residualPattern?: string;
  heatmapDataUrl?: string;
}

// ====================== Image authenticity pipeline ======================

export type ImageSignalId = 'c2pa' | 'ai_classifier' | 'metadata' | 'manipulation' | 'reverse_search';

/** ran = produced a result; unavailable = not configured/installed; error = failed or timed out; skipped = not applicable. */
export type ImageSignalStatus = 'ran' | 'unavailable' | 'error' | 'skipped';

/** What a signal's result points towards. 'context' = informational only (it never moves the verdict on its own). */
export type ImageSignalFinding = 'supports_real' | 'neutral' | 'suspicious' | 'manipulated' | 'ai_generated' | 'context';

export interface ImageSignalResult {
  id: ImageSignalId;
  label: string;
  status: ImageSignalStatus;
  finding: ImageSignalFinding;
  strength: 'weak' | 'moderate' | 'strong';
  /** Short, plain-language result shown to the user. */
  summary: string;
  /** Provider / engine that produced the result, e.g. "Sightengine (genai)". */
  engine?: string;
  /** 0–1 score when the signal produces one (AI probability, TruFor tamper score). */
  score?: number;
  details?: Record<string, any>;
  durationMs?: number;
}

/** no_ai_detected: the classifier rules out AI generation, but nothing confirms a real capture (no camera metadata,
 * signed camera credentials or clean manipulation check), so it is not called "likely real". */
export type ImageVerdict = 'likely_real' | 'no_ai_detected' | 'suspicious' | 'likely_ai_generated' | 'inconclusive';

export interface ImagePipelineReport {
  verdict: ImageVerdict;
  verdictLabel: string;
  /** Confidence in the verdict, 0–100. Capped below 100 by design (IMAGE_MAX_CONFIDENCE, default 95). */
  confidence: number;
  /** Rules that produced the verdict, in plain language. */
  reasons: string[];
  signals: ImageSignalResult[];
  thresholds: { aiFake: number; aiSuspicious: number; manipulation: number; maxConfidence: number };
  /** TruFor localization heatmap (live response only; not stored in history). */
  manipulationHeatmapDataUrl?: string;
}

/** What kind of picture it is; the "text" kinds are judged mainly on whether their text is true. */
export type ImageTextKind =
  | 'news_screenshot'
  | 'social_post_screenshot'
  | 'chat_screenshot'
  | 'document_or_notice'
  | 'quote_card'
  | 'meme'
  | 'text_graphic'
  | 'photo_with_caption'
  | 'photo_no_text'
  | 'other';

export interface ImageTextReading {
  hasText: boolean;
  kind: ImageTextKind;
  /** Text visible in the image, as written (original language and script). */
  text: string;
  language?: string;
  /** The central checkable claim, in the image's language. */
  mainClaim?: string;
  otherClaims: string[];
  /** Outlet, account, logo or authority the image presents itself as coming from. */
  attributedSource?: string;
  dateShown?: string;
  /** Short English web-search query used to look for evidence. */
  searchQuery?: string;
  /** False when the image makes no factual claim (greeting, advert, plain photo). */
  checkable: boolean;
  model?: string;
}

/** What was said in a voice note or audio clip, transcribed by Gemini (server/voiceNote.ts). */
export interface VoiceTranscript {
  /** False when the clip has no clear speech (music, silence, noise). */
  hasSpeech: boolean;
  /** What was said, in the original language and script (not translated). */
  transcript: string;
  language?: string;
  /** The central checkable claim, in the speaker's language. */
  mainClaim?: string;
  otherClaims: string[];
  /** Who the speaker says they are or quotes ("a doctor at AIIMS", "a bank officer"), as said. */
  attributedSource?: string;
  /** Short English web-search query used to look for evidence. */
  searchQuery?: string;
  /** False when nothing factual is claimed (greeting, song, chat). */
  checkable: boolean;
  /** Clip length in seconds, when the model reported it. */
  durationSeconds?: number;
  model?: string;
}

export interface MediaForensicsReport {
  /** Set when this report was reused from an identical earlier check of the same file (ISO time). */
  cachedFrom?: string;
  /** Combined five-signal verdict (images and videos; video signals are adapted, see server/imageSignals/video.ts). */
  imagePipeline?: ImagePipelineReport;
  mediaType: 'image' | 'video';
  assessment: 'Likely Authentic' | 'Potentially Manipulated' | 'Synthetic / Digital Render' | 'Synthetic / AI-Generated' | 'Misleading Context' | 'Inconclusive';
  confidence: Confidence;
  exifData?: {
    cameraMake?: string;
    cameraModel?: string;
    softwareUsed?: string;
    originalDate?: string;
    resolution?: string;
    gpsCoordinates?: string;
    compressionSignature?: string;
    /** Images: EXIF state ('Not checked' for non-JPEG). Videos: container metadata state. */
    metadataIntegrity: 'Intact' | 'No EXIF found' | 'Modified' | 'Not checked' | 'Camera metadata' | 'No camera metadata' | 'Re-encoded';
  };
  elaScore?: number; // 0 - 100 Error Level Analysis anomaly
  elaHeatmapDataUrl?: string;
  analysisEngines?: string[];
  aiGeneratedProbability?: number; // 0 - 100
  syntheticProbability?: number;
  noiseAnalysis?: NoiseLevelAnalysis;
  manipulationIndicators: string[];
  limitations: string[];
  originalContextFound?: boolean;
  originalEarliestDate?: string;
  originalSourceUrl?: string;
  reverseContextNote?: string;
  frameAnalysis?: VideoFrameAnomaly[];
  /** Images: perceptual fingerprints (16 hex digits each) used to recognise recycled photos (server/photoMemory.ts). */
  fingerprints?: PhotoFingerprints;
  /** A photo flagged in an earlier check that this image matches (Media Check page). */
  photoMatch?: PhotoMatch;
}

export interface PhotoFingerprints {
  full: string;
  centre: string;
  mirrored: string;
}

/** A recycled photo: this image matches one that an earlier check rated false, misleading or manipulated. */
export interface PhotoMatch {
  /** 0 to 64 bits different (0 = the same picture); matches are 10 or less. */
  distance: number;
  /** How the copy differs: the same picture (resized or recompressed), cropped or bordered, or mirrored. */
  how: 'same' | 'cropped' | 'mirrored';
  checkedAt: string;
  claim: string;
  verdict: Verdict;
  confidence: Confidence;
  /** The media assessment of the earlier check, when the picture itself was flagged. */
  assessment?: MediaForensicsReport['assessment'];
  source?: { name: string; url: string };
  timesSeen: number;
}

export interface VerificationSourceCitation {
  title: string;
  publisher: string;
  url: string;
  type: string;
}

export interface VerificationResult {
  id: string;
  timestamp: string;
  inputType: 'text' | 'url' | 'image' | 'video' | 'social' | 'audio';
  inputContent: string;
  language: string;
  verdict: Verdict;
  confidence: Confidence;
  claim: string;
  extractedClaims: ExtractedClaim[];
  summary: string;
  supporting_evidence: EvidenceItem[];
  contradicting_evidence: EvidenceItem[];
  context: string[];
  source_assessment: SourceAssessment;
  ai_explanation: string;
  limitations: string[];
  sources: VerificationSourceCitation[];
  media_forensics?: MediaForensicsReport;
  /** Images only: the text read from the image (screenshots, forwards, notices) and the claim that was fact-checked. */
  imageText?: ImageTextReading;
  /** Voice notes: what was said and the claim taken from it. */
  voiceText?: VoiceTranscript;
  modelVersion: string;
  safetyDisclaimer: string;
  /** false when the AI could not be reached and nothing was checked; such results are not saved. */
  analysisPerformed?: boolean;
  /** Set when this result was reused from an identical earlier check (ISO time of that check). */
  cachedFrom?: string;
  sharesOrViews?: number;
  /** Manipulation tactics found in the message text (urgency, chain-forward pressure, ...). Signs, not proof. */
  redFlags?: RedFlag[];
  /** A very similar rumour checked earlier: either this result was answered from it, or it is shown as a note. */
  rumourMatch?: RumourMatch;
  /** Images: this photo was flagged in an earlier check (recycled photo). */
  photoMatch?: PhotoMatch;
}

export type RedFlagKind =
  | 'urgency'
  | 'chain_forward'
  | 'vague_authority'
  | 'free_money'
  | 'personal_details'
  | 'suspicious_link'
  | 'fear'
  | 'secrecy'
  | 'miracle_cure'
  | 'shouting';

export interface RedFlag {
  kind: RedFlagKind;
  /** Short name, e.g. "False urgency" (in the result's language where available). */
  label: string;
  /** Why this tactic is used to spread rumours. */
  explanation: string;
  /** The words in the message that triggered it. */
  excerpts: string[];
}

export interface RumourMatch {
  /** 0 to 1: how similar the new message is to the remembered one. */
  similarity: number;
  /** true: this result is the remembered check, reused. false: shown only as a "seen before" note. */
  reused: boolean;
  /** When the remembered rumour was checked (ISO). */
  checkedAt: string;
  claim: string;
  verdict: Verdict;
  confidence: Confidence;
  /** The fact-checker or first source behind the remembered verdict. */
  source?: { name: string; url: string };
  /** How many times this rumour has been matched before. */
  timesSeen: number;
}

/**
 * Hand-curated facts about a well-known source. Only checkable facts live here (founding year, ownership,
 * type, IFCN listing); no reliability scores, because none can be computed from TruthCheck's data.
 */
export interface SourceProfile {
  id: string;
  publisher: string;
  domain: string;
  sourceType: string;
  ownership?: string;
  foundedYear?: number;
  /** true = listed as an IFCN signatory when curated; undefined = not claimed either way. Status expires, so link to the IFCN list. */
  ifcnSignatory?: boolean;
  description?: string;
}

/** How often a domain was used as evidence in real (non-demo) TruthCheck verifications. */
export interface SourceUsage {
  /** Number of verifications that cited this domain (as a source or as evidence). */
  citedIn: number;
  supportingEvidence: number;
  contradictingEvidence: number;
  /** Verdicts of the claims this source was used for. Describes the claims, not the source's accuracy. */
  claimVerdicts: VerdictBreakdown;
  lastCitedAt: string | null;
}

export interface SourceIntelligenceEntry extends SourceProfile {
  /** true when the profile comes from the curated list; false when the domain was only seen in verifications. */
  curated: boolean;
  usage: SourceUsage;
}




export interface BotMessage {
  id: string;
  sender: 'user' | 'bot';
  text?: string;
  mediaType?: 'text' | 'image' | 'voice' | 'url';
  mediaUrl?: string;
  audioDurationSeconds?: number;
  timestamp: string;
  status: 'sent' | 'processing' | 'delivered';
  verificationCard?: {
    verdict: Verdict;
    confidence: Confidence;
    claim: string;
    why: string;
    sources: { title: string; publisher: string; url: string }[];
    fullAnalysisId?: string;
  };
}

export interface SocialPost {
  id: string;
  platform: 'X' | 'Reddit' | 'Facebook' | 'Telegram' | 'Web';
  author: string;
  handle: string;
  avatar: string;
  content: string;
  timestamp: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'none';
  likes: number;
  reposts: number;
  detectedClaim: string;
  verdictBadge: Verdict;
  confidence: Confidence;
  verificationResult: VerificationResult;
}

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
  sampleQuery: string;
  region: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar_url?: string;
  createdAt: string;
}

export interface AuthResponse {
  message?: string;
  token?: string;
  user?: User;
  error?: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  role?: string;
}

