/**
 * Shareable result card: what goes on it and the WhatsApp-ready text. Pure functions (no DOM) so they can be
 * unit-tested; the image itself is drawn by renderShareCard.ts.
 *
 * The card is meant to be dropped into the chat where a rumour started, so it has to stand on its own:
 * verdict, the claim it is about, a short reason, where the evidence came from and an honest caveat.
 * It never contains the submitted file, data URLs or anything about the user.
 */
import type { Confidence, EvidenceItem, MediaForensicsReport, SourceTier, Verdict, VerificationResult } from '../types';

export interface VerdictTheme {
  /** Banner colour on the card. */
  color: string;
  /** Plain-language meaning of the verdict, shown under it. */
  meaning: string;
  /** Leading symbol in the chat text. */
  emoji: string;
}

export const VERDICT_THEMES: Record<Verdict, VerdictTheme> = {
  'LIKELY TRUE': { color: '#15803D', meaning: 'The available evidence supports this claim.', emoji: '✅' },
  'LIKELY FALSE': { color: '#B91C1C', meaning: 'The available evidence contradicts this claim.', emoji: '❌' },
  MISLEADING: { color: '#B45309', meaning: 'Partly accurate, but missing important context.', emoji: '⚠️' },
  'PARTIALLY TRUE': { color: '#B45309', meaning: 'Some parts are accurate, others are not.', emoji: '⚠️' },
  'MANIPULATED MEDIA': { color: '#B91C1C', meaning: 'The media shows signs of editing or AI generation.', emoji: '🚫' },
  SATIRE: { color: '#475569', meaning: 'This is parody or satire, not a factual report.', emoji: '🎭' },
  OPINION: { color: '#334155', meaning: 'This is an opinion, not a checkable fact.', emoji: '💬' },
  UNVERIFIED: { color: '#475569', meaning: 'Not enough reliable evidence to confirm or deny this.', emoji: '❓' },
};

export interface ShareSource {
  publisher: string;
  url: string;
  domain: string;
}

/** One line in the card's evidence list: a source (verification) or a signal that ran (media forensics). */
export interface ShareListItem {
  primary: string;
  secondary?: string;
  url?: string;
}

export interface ShareCardModel {
  /** Big banner text, e.g. "LIKELY FALSE" or "SYNTHETIC / AI-GENERATED". */
  headline: string;
  theme: VerdictTheme;
  /** Shown as a pill; omitted when the result has no meaningful confidence (UNVERIFIED). */
  confidence?: Confidence;
  /** What the verdict is about, shown in quotes (verification claims). Omitted for media-only checks. */
  claim?: string;
  /** Section title above the claim / image, e.g. "Claim · Screenshot / image text". */
  subjectLabel: string;
  /** Short reason. */
  reason: string;
  listTitle: string;
  items: ShareListItem[];
  /** One-line honest caveat, stronger when the result is weak. */
  caveat: string;
  checkedAt: string;
  /** Data URL of the checked image when it is safe to draw (inline image data only). */
  imageDataUrl?: string;
  /** Names of manipulation tactics found in the message ("False urgency", ...), shown in the share text. */
  warnings?: string[];
}

const TIER_RANK: Record<SourceTier, number> = {
  TIER_1_PRIMARY: 0,
  TIER_2_REPUTABLE_FACTCHECK: 1,
  TIER_3_SECONDARY: 2,
  TIER_4_UNVERIFIED: 3,
};

export const MAX_SHARE_SOURCES = 3;
const MAX_CLAIM_CHARS = 280;
const MAX_REASON_CHARS = 360;

function clean(s: string | undefined | null): string {
  return (s || '').replace(/\s+/g, ' ').trim();
}

/** Cuts at a word boundary and adds an ellipsis; never cuts inside a word unless there is no space. */
export function truncate(text: string, max: number): string {
  const t = clean(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, '') + '…';
}

/** Whole sentences up to the limit; falls back to a word-boundary cut when the first sentence is too long. */
export function firstSentences(text: string, max: number): string {
  const t = clean(text);
  if (t.length <= max) return t;
  const sentences = t.match(/[^.!?।]+[.!?।]+(?=\s|$)|[^.!?।]+$/g) || [t];
  let out = '';
  for (const s of sentences) {
    const next = (out + ' ' + s.trim()).trim();
    if (next.length > max) break;
    out = next;
  }
  return out || truncate(t, max);
}

export function domainOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Evidence the verdict rests on, strongest first: for a false/manipulated verdict the contradicting evidence
 * leads, for a true one the supporting evidence; within each, primary and fact-check sources first.
 * Falls back to the cited sources. One entry per domain.
 */
export function pickShareSources(result: VerificationResult, max = MAX_SHARE_SOURCES): ShareSource[] {
  const contradicting = result.contradicting_evidence || [];
  const supporting = result.supporting_evidence || [];
  const lead = result.verdict === 'LIKELY TRUE' ? [supporting, contradicting] : [contradicting, supporting];
  const byTier = (items: EvidenceItem[]) =>
    [...items].sort((a, b) => (TIER_RANK[a.sourceTier] ?? 9) - (TIER_RANK[b.sourceTier] ?? 9));

  const candidates: Array<{ publisher: string; url: string }> = [
    ...byTier(lead[0]),
    ...byTier(lead[1]),
    ...(result.sources || []),
  ];

  const seen = new Set<string>();
  const out: ShareSource[] = [];
  for (const c of candidates) {
    const domain = domainOf(c.url);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    out.push({ publisher: clean(c.publisher) || domain, url: c.url, domain });
    if (out.length >= max) break;
  }
  return out;
}

function inputLabelFor(result: VerificationResult): string {
  switch (result.inputType) {
    case 'image':
      return result.imageText?.hasText && result.imageText.checkable ? 'Screenshot / image text' : 'Image';
    case 'video':
      return 'Video';
    case 'audio':
      return 'Voice note';
    case 'url':
      return 'Web article';
    case 'social':
      return 'Social media post';
    default:
      return 'Forwarded message';
  }
}

export function caveatFor(result: VerificationResult, sourceCount: number): string {
  if (result.verdict === 'UNVERIFIED' || sourceCount === 0) {
    return 'Not confirmed either way. Please do not forward this as fact.';
  }
  if (result.confidence === 'LOW') {
    return 'Low-confidence AI-assisted check. Read the sources before relying on it.';
  }
  return 'AI-assisted check, not an official ruling. Read the sources before forwarding.';
}

/** Only inline images are drawn on the card; remote URLs would taint the canvas and are never fetched. */
function safeImageDataUrl(type: string, content: string | undefined): string | undefined {
  if (type !== 'image') return undefined;
  const c = content || '';
  return /^data:image\/(png|jpe?g|webp|gif|bmp);base64,/i.test(c) ? c : undefined;
}

function claimLabel(inputLabel: string): string {
  return inputLabel === 'Forwarded message' ? 'Claim' : `Claim · ${inputLabel}`;
}

export function buildShareCardModel(result: VerificationResult): ShareCardModel {
  const theme = VERDICT_THEMES[result.verdict] || VERDICT_THEMES.UNVERIFIED;
  const verdict: Verdict = VERDICT_THEMES[result.verdict] ? result.verdict : 'UNVERIFIED';
  const sources = pickShareSources(result);
  const imageClaim = result.imageText?.checkable ? clean(result.imageText.mainClaim) : '';
  return {
    headline: verdict,
    theme,
    confidence: verdict === 'UNVERIFIED' ? undefined : result.confidence,
    claim: truncate(clean(result.claim) || imageClaim || 'Submitted content', MAX_CLAIM_CHARS),
    subjectLabel: claimLabel(inputLabelFor(result)),
    reason: firstSentences(result.summary, MAX_REASON_CHARS),
    listTitle: 'Sources',
    items: sources.map((s) => ({ primary: s.publisher, secondary: s.publisher.toLowerCase() === s.domain ? undefined : s.domain, url: s.url })),
    caveat: caveatFor(result, sources.length),
    checkedAt: result.cachedFrom || result.timestamp,
    ...(result.redFlags?.length ? { warnings: result.redFlags.slice(0, 4).map((f) => f.label) } : {}),
    imageDataUrl: safeImageDataUrl(result.inputType, result.inputContent),
  };
}

// ---------------------------------------------------------------- media forensics

type Assessment = MediaForensicsReport['assessment'];

export const ASSESSMENT_THEMES: Record<Assessment, VerdictTheme> = {
  'Likely Authentic': { color: '#15803D', meaning: 'No signs of editing or AI generation were found.', emoji: '✅' },
  'Potentially Manipulated': { color: '#B91C1C', meaning: 'Signs of editing or tampering were found.', emoji: '🚫' },
  'Synthetic / AI-Generated': { color: '#B91C1C', meaning: 'This looks made or altered with AI.', emoji: '🤖' },
  'Synthetic / Digital Render': { color: '#B45309', meaning: 'This looks like a digital render, not a camera photo.', emoji: '⚠️' },
  'Misleading Context': { color: '#B45309', meaning: 'The media may be real but shown in a misleading context.', emoji: '⚠️' },
  Inconclusive: { color: '#475569', meaning: 'The checks could not tell whether this is real or generated.', emoji: '❓' },
};

const MAX_SIGNAL_ITEMS = 4;

/** The authenticity signals that actually produced a result, strongest finding first; falls back to visual indicators. */
export function pickForensicsItems(report: MediaForensicsReport, max = MAX_SIGNAL_ITEMS): ShareListItem[] {
  const items: ShareListItem[] = [];
  const signals = (report.imagePipeline?.signals || []).filter((s) => s.status === 'ran' && clean(s.summary));
  const rank = (f: string) => (f === 'ai_generated' || f === 'manipulated' ? 0 : f === 'suspicious' ? 1 : f === 'supports_real' ? 2 : 3);
  for (const s of [...signals].sort((a, b) => rank(a.finding) - rank(b.finding))) {
    items.push({ primary: clean(s.label), secondary: truncate(s.summary, 90) });
  }
  if (!items.length) {
    for (const ind of report.manipulationIndicators || []) if (clean(ind)) items.push({ primary: truncate(ind, 90) });
  }
  const earlier = report.originalSourceUrl && domainOf(report.originalSourceUrl);
  if (earlier) {
    items.unshift({
      primary: report.originalEarliestDate ? `Earlier copy found (${clean(report.originalEarliestDate)})` : 'Earlier copy found',
      secondary: earlier,
      url: report.originalSourceUrl,
    });
  }
  return items.slice(0, max);
}

export function forensicsCaveat(report: MediaForensicsReport): string {
  if (report.assessment === 'Inconclusive') return 'Not confirmed either way. Please do not forward this as proof.';
  if (report.assessment === 'Likely Authentic') {
    return 'A genuine photo or video can still be shared with a false caption or an old date. Check the claim too.';
  }
  if (report.confidence === 'LOW') return 'Low-confidence automated check. Treat it as a warning sign, not proof.';
  return 'Automated forensic check, not an official ruling. Detectors can be wrong.';
}

/** Card for the Media Forensics page. mediaUrl is the analysed image (drawn only when it is inline data). */
export function buildForensicsShareModel(report: MediaForensicsReport, mediaUrl?: string, now = new Date()): ShareCardModel {
  const assessment: Assessment = ASSESSMENT_THEMES[report.assessment] ? report.assessment : 'Inconclusive';
  const reasons = report.imagePipeline?.reasons?.length
    ? report.imagePipeline.reasons.map((r) => clean(r).replace(/([^.!?])$/, '$1.')).join(' ')
    : clean(report.reverseContextNote);
  return {
    headline: assessment.toUpperCase(),
    theme: ASSESSMENT_THEMES[assessment],
    confidence: assessment === 'Inconclusive' ? undefined : report.confidence,
    subjectLabel: report.mediaType === 'video' ? 'Checked video' : 'Checked image',
    reason: firstSentences(reasons, MAX_REASON_CHARS),
    listTitle: 'What the checks found',
    items: pickForensicsItems(report),
    caveat: forensicsCaveat(report),
    checkedAt: report.cachedFrom || now.toISOString(),
    imageDataUrl: safeImageDataUrl(report.mediaType, mediaUrl),
  };
}

export function formatCheckedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** WhatsApp markup: *bold* and _italic_ must not contain the marker character or they break. */
function waSafe(s: string): string {
  return s.replace(/[*_~`]/g, '');
}

/** Text for WhatsApp/Telegram: short, readable on a phone, with the evidence links. */
export function buildShareTextFromModel(m: ShareCardModel): string {
  const date = formatCheckedDate(m.checkedAt);
  const lines = [`${m.theme.emoji} *${waSafe(m.headline)}*${m.confidence ? ` (${m.confidence.toLowerCase()} confidence)` : ''}`];
  if (m.claim) lines.push('', `*Claim:* "${waSafe(m.claim)}"`);
  if (m.reason) lines.push('', `*Why:* ${waSafe(m.reason)}`);
  if (m.items.length) {
    lines.push(
      '',
      `*${m.listTitle}:*`,
      ...m.items.map((it) => {
        const tail = it.url || it.secondary;
        return `• ${waSafe(it.primary)}${tail ? `: ${it.url ? it.url : waSafe(tail)}` : ''}`;
      }),
    );
  }
  if (m.warnings?.length) lines.push('', `🚩 *Warning signs in the message:* ${m.warnings.map(waSafe).join(', ')}`);
  lines.push('', `_${waSafe(m.caveat)}_`, `_Checked with TruthCheck${date ? ` on ${date}` : ''}_`);
  return lines.join('\n');
}

export function buildShareText(result: VerificationResult): string {
  return buildShareTextFromModel(buildShareCardModel(result));
}

export function buildForensicsShareText(report: MediaForensicsReport, mediaUrl?: string): string {
  return buildShareTextFromModel(buildForensicsShareModel(report, mediaUrl));
}

/**
 * Greedy line wrapping with a caller-supplied width measure (canvas measureText in the browser).
 * Words longer than a line are split by character. When text exceeds maxLines the last line ends with "…".
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number, maxLines = Infinity): string[] {
  const words = clean(text).split(' ').filter(Boolean);
  const lines: string[] = [];
  let line = '';

  const pushWordPieces = (word: string) => {
    let piece = '';
    for (const ch of Array.from(word)) {
      if (piece && measure(piece + ch) > maxWidth) {
        lines.push(piece);
        piece = ch;
      } else piece += ch;
    }
    return piece;
  };

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = measure(word) > maxWidth ? pushWordPieces(word) : word;
  }
  if (line) lines.push(line);

  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && measure(last + '…') > maxWidth) last = last.slice(0, -1).trimEnd();
  kept[maxLines - 1] = last.replace(/[\s,;:.–-]+$/, '') + '…';
  return kept;
}
