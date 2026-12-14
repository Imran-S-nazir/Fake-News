import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  HelpCircle,
  ExternalLink,
  Copy,
  Check,
  Download,
  ShieldCheck,
  Layers,
  FileText,
  AlertOctagon,
  Building,
  Info,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Share2,
} from 'lucide-react';
import { VerificationResult, Verdict, Confidence, SourceProfile, EvidenceItem } from '../types';
import { ImageSignalsPanel } from './ImageSignalsPanel';
import { CachedNotice } from './CachedNotice';
import { RedFlagsPanel } from './RedFlagsPanel';
import { ListenButton } from './ListenButton';
import { RumourMemoryNotice } from './RumourMemoryNotice';
import { RecycledPhotoNotice } from './RecycledPhotoNotice';
import { ImageTextPanel, isTextImageReading } from './ImageTextPanel';
import { VoiceTranscriptPanel } from './VoiceTranscriptPanel';
import { CURATED_SOURCES } from '../data/knowledgeBase';
import { SourceDetailModal } from './SourceDetailModal';
import { useBookmarks } from '../context/BookmarksContext';
import { ShareResultDialog } from './ShareResultDialog';
import { buildShareCardModel, buildShareText } from '../utils/shareCard';

interface VerificationResultCardProps {
  result: VerificationResult;
  onInspectMedia?: () => void;
  /** Shown with the "reused result" notice: runs the same check again without the cache. */
  onRecheck?: () => void;
}

export const VerificationResultCard: React.FC<VerificationResultCardProps> = ({
  result,
  onInspectMedia,
  onRecheck,
}) => {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const shareModel = useMemo(() => (sharing ? buildShareCardModel(result) : null), [sharing, result]);
  const [selectedSourceAudit, setSelectedSourceAudit] = useState<SourceProfile | null>(null);

  const getVerdictStyle = (verdict: Verdict) => {
    switch (verdict) {
      case 'LIKELY TRUE':
        return {
          bg: 'bg-[#15803D]/10 border-[#15803D]/30 text-[#15803D] dark:text-green-400',
          badgeBg: 'bg-[#15803D] text-white',
          badgeText: '#15803D',
          icon: CheckCircle2,
          description: 'The available evidence supports the main claim.',
        };
      case 'LIKELY FALSE':
        return {
          bg: 'bg-[#B91C1C]/10 border-[#B91C1C]/30 text-[#B91C1C] dark:text-red-400',
          badgeBg: 'bg-[#B91C1C] text-white',
          badgeText: '#B91C1C',
          icon: XCircle,
          description: 'The available evidence contradicts the main claim.',
        };
      case 'MISLEADING':
        return {
          bg: 'bg-[#B45309]/10 border-[#B45309]/30 text-[#B45309] dark:text-amber-400',
          badgeBg: 'bg-[#B45309] text-white',
          badgeText: '#B45309',
          icon: AlertTriangle,
          description: 'The claim contains some accurate information but lacks important context.',
        };
      case 'MANIPULATED MEDIA':
        return {
          bg: 'bg-[#B91C1C]/10 border-[#B91C1C]/30 text-[#B91C1C] dark:text-red-400',
          badgeBg: 'bg-[#B91C1C] text-white',
          badgeText: '#B91C1C',
          icon: AlertOctagon,
          description: 'Visual or audio media shows structural manipulation or artificial synthesis.',
        };
      case 'SATIRE':
        return {
          bg: 'bg-slate-500/10 border-slate-400/30 text-slate-700 dark:text-slate-300',
          badgeBg: 'bg-[#475569] text-white',
          badgeText: '#475569',
          icon: FileText,
          description: 'Identified as parody, comedy, or satirical expression.',
        };
      case 'OPINION':
        return {
          bg: 'bg-slate-500/10 border-slate-400/30 text-slate-700 dark:text-slate-300',
          badgeBg: 'bg-[#334155] text-white',
          badgeText: '#334155',
          icon: FileText,
          description: 'Expresses a subjective viewpoint or aesthetic judgment rather than a verifiable fact.',
        };
      case 'UNVERIFIED':
      default:
        return {
          bg: 'bg-[#475569]/10 border-[#475569]/30 text-[#475569] dark:text-slate-300',
          badgeBg: 'bg-[#475569] text-white',
          badgeText: '#475569',
          icon: HelpCircle,
          description: 'There is not enough reliable evidence to establish the claim.',
        };
    }
  };

  const { isBookmarked: isIdBookmarked, toggleBookmark } = useBookmarks();
  const isBookmarked = isIdBookmarked(result.id);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [bookmarkError, setBookmarkError] = useState(false);

  const handleToggleBookmark = async () => {
    setBookmarkBusy(true);
    setBookmarkError(false);
    const ok = await toggleBookmark(result.id);
    if (!ok) setBookmarkError(true);
    setBookmarkBusy(false);
  };

  const style = getVerdictStyle(result.verdict);
  const VerdictIcon = style.icon;

  const handleCopySummary = () => {
    const text = buildShareText(result);
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadJSON = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `truthcheck-report-${result.id}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div
      id={`verification-result-${result.id}`}
      className="bg-white dark:bg-[#1E293B] rounded-2xl overflow-hidden border border-[#E2E5E9] dark:border-slate-800 shadow-sm transition-all font-sans"
    >
      {shareModel && <ShareResultDialog model={shareModel} id={result.id} onClose={() => setSharing(false)} />}

      {result.cachedFrom && (
        <div className="px-6 pt-4">
          <CachedNotice cachedFrom={result.cachedFrom} onRecheck={onRecheck} />
        </div>
      )}

      {result.rumourMatch && (
        <div className="px-6 pt-4">
          <RumourMemoryNotice match={result.rumourMatch} onRecheck={onRecheck} />
        </div>
      )}

      {result.photoMatch && (
        <div className="px-6 pt-4">
          <RecycledPhotoNotice match={result.photoMatch} />
        </div>
      )}

      {/* 1. Header Banner: Verification Result & Confidence Level */}
      <div className="p-6 bg-[#F8F7F3] dark:bg-slate-900 border-b border-[#E2E5E9] dark:border-slate-800 relative">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-widest flex items-center gap-2 mb-2">
              <ShieldCheck className="w-4 h-4 text-[#0F766E]" />
              <span>Verification Result</span>
              <span className="text-[#94A3B8] font-mono text-[10px]">#{result.id}</span>
            </div>

            <div className="flex items-center gap-3.5">
              <div className={`p-3 rounded-xl ${style.bg} border flex items-center justify-center`}>
                <VerdictIcon className="w-8 h-8" />
              </div>
              <div>
                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#172033] dark:text-white flex items-center gap-2 font-serif">
                  {result.verdict}
                </h2>
                <p className="text-xs font-medium text-[#334155] dark:text-slate-300 mt-0.5">
                  {style.description}
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <span className="text-xs font-bold text-[#64748B] dark:text-slate-400">
                    Confidence Level:
                  </span>
                  <span
                    className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-md ${
                      result.confidence === 'HIGH'
                        ? 'bg-[#15803D]/15 text-[#15803D] border border-[#15803D]/30'
                        : result.confidence === 'MEDIUM'
                        ? 'bg-[#B45309]/15 text-[#B45309] border border-[#B45309]/30'
                        : 'bg-[#475569]/15 text-[#475569] border border-[#475569]/30'
                    }`}
                  >
                    {result.confidence}
                  </span>
                  <span className="text-[11px] text-[#64748B] dark:text-slate-400 hidden sm:inline font-medium">
                    (AI estimate; see evidence and limitations below)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleToggleBookmark}
              disabled={bookmarkBusy}
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
              title={bookmarkError ? 'Could not update bookmark. Try again.' : isBookmarked ? 'Remove bookmark' : 'Bookmark this analysis'}
            >
              {isBookmarked ? <BookmarkCheck className="w-3.5 h-3.5 text-[#0F766E]" /> : <Bookmark className="w-3.5 h-3.5 text-[#64748B]" />}
              <span>{bookmarkError ? 'Retry' : isBookmarked ? 'Saved' : 'Save'}</span>
            </button>

            <button
              onClick={() => setSharing(true)}
              className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white border border-[#0F766E] text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="Make a shareable card for WhatsApp and other chats"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>

            <ListenButton result={result} />

            <button
              onClick={handleCopySummary}
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="Copy Summary"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5 text-[#64748B]" />}
              <span>{copied ? 'Copied' : 'Copy Report'}</span>
            </button>

            <button
              onClick={handleDownloadJSON}
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="Export Report"
            >
              <Download className="w-3.5 h-3.5 text-[#64748B]" />
              <span>Export</span>
            </button>
          </div>
        </div>
      </div>

      <div className="p-6 space-y-6">
        {/* 2. Core Extracted Claim Box */}
        <section id="section-claim" className="space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
            <span className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#0F766E]" />
              Submitted Claim Analyzed
            </span>
            {result.extractedClaims[0]?.claimType && (
              <span className="px-2.5 py-0.5 rounded bg-[#F8F7F3] dark:bg-slate-800 text-[#0F766E] dark:text-teal-300 border border-[#E2E5E9] dark:border-slate-700 text-[11px] font-semibold">
                {result.extractedClaims[0].claimType}
              </span>
            )}
          </div>

          <div className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 text-[#172033] dark:text-slate-100 font-serif font-bold text-base sm:text-lg leading-relaxed">
            "{result.claim}"
          </div>

          {/* Identified Entities & Verifiability */}
          {result.extractedClaims.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="text-[#64748B] font-semibold">Entities Identified:</span>
              {result.extractedClaims[0].entities.map((ent, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 text-[#334155] dark:text-slate-300 border border-[#E2E5E9] dark:border-slate-700 text-[11px] font-medium"
                >
                  {ent}
                </span>
              ))}
              <span className="ml-auto text-[11px] text-[#64748B]">
                Verifiability: <strong className="text-[#172033] dark:text-slate-200">{result.extractedClaims[0].verifiability}</strong>
              </span>
            </div>
          )}
        </section>

        {result.imageText && <ImageTextPanel reading={result.imageText} />}
        {result.voiceText && <VoiceTranscriptPanel voice={result.voiceText} />}

        {/* 3. Executive Verification Summary */}
        <section id="section-summary" className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/60 border border-[#E2E5E9] dark:border-slate-800">
          <h4 className="text-xs font-extrabold text-[#172033] dark:text-slate-200 uppercase tracking-wider mb-2 flex items-center gap-1.5 font-serif">
            <FileText className="w-4 h-4 text-[#0F766E]" />
            Verification Summary
          </h4>
          <p className="text-sm text-[#334155] dark:text-slate-200 leading-relaxed font-sans">{result.summary}</p>
        </section>

        {/* 3b. Manipulation tactics found in the message (rules, not AI) */}
        {result.redFlags && result.redFlags.length > 0 && <RedFlagsPanel flags={result.redFlags} />}

        {/* 4. Evidence Matrix: Supporting Evidence, Contradicting Evidence & Important Context */}
        <section id="section-evidence" className="space-y-3">
          <h4 className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 font-serif">
            <ShieldCheck className="w-4 h-4 text-[#0F766E]" />
            Evidence Analysis
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Supporting Evidence */}
            <div className="p-4 rounded-xl bg-[#15803D]/5 border border-[#15803D]/20 space-y-3">
              <div className="flex items-center gap-1.5 text-[#15803D] text-xs font-extrabold uppercase tracking-wider font-serif">
                <CheckCircle2 className="w-4 h-4" />
                <span>Supporting Evidence ({result.supporting_evidence.length})</span>
              </div>

              {result.supporting_evidence.length === 0 ? (
                <p className="text-xs text-[#64748B] italic">No supporting evidence was found among the sources retrieved for this check.</p>
              ) : (
                <div className="space-y-2.5">
                  {result.supporting_evidence.map((ev) => (
                    <div key={ev.id} className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-[#15803D]/20 text-xs space-y-1.5 shadow-sm">
                      <div className="flex items-center justify-between font-bold text-[#172033] dark:text-slate-200">
                        <span className="flex items-center gap-1.5">
                          {ev.publisher}
                          {ev.factChecker && <FactCheckerBadge ev={ev} />}
                        </span>
                        {ev.publishedDate && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#15803D]/10 text-[#15803D] font-mono">{ev.publishedDate}</span>
                        )}
                      </div>
                      <p className="text-[#334155] dark:text-slate-300 text-xs leading-snug">{ev.finding}</p>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                        <EvidenceSourceType ev={ev} />
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#0F766E] hover:underline font-bold flex items-center gap-1"
                        >
                          <span>{ev.title}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Contradicting Evidence */}
            <div className="p-4 rounded-xl bg-[#B91C1C]/5 border border-[#B91C1C]/20 space-y-3">
              <div className="flex items-center gap-1.5 text-[#B91C1C] text-xs font-extrabold uppercase tracking-wider font-serif">
                <XCircle className="w-4 h-4" />
                <span>Contradicting Evidence ({result.contradicting_evidence.length})</span>
              </div>

              {result.contradicting_evidence.length === 0 ? (
                <p className="text-xs text-[#64748B] italic">No contradicting evidence was found among the sources retrieved for this check.</p>
              ) : (
                <div className="space-y-2.5">
                  {result.contradicting_evidence.map((ev) => (
                    <div key={ev.id} className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-[#B91C1C]/20 text-xs space-y-1.5 shadow-sm">
                      <div className="flex items-center justify-between font-bold text-[#172033] dark:text-slate-200">
                        <span className="flex items-center gap-1.5">
                          {ev.publisher}
                          {ev.factChecker && <FactCheckerBadge ev={ev} />}
                        </span>
                        {ev.publishedDate && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#B91C1C]/10 text-[#B91C1C] font-mono">{ev.publishedDate}</span>
                        )}
                      </div>
                      <p className="text-[#334155] dark:text-slate-300 text-xs leading-snug">{ev.finding}</p>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                        <EvidenceSourceType ev={ev} />
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#0F766E] hover:underline font-bold flex items-center gap-1"
                        >
                          <span>{ev.title}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Important Context Callout */}
          {result.context && result.context.length > 0 && (
            <div className="p-4 rounded-xl bg-[#B45309]/5 border border-[#B45309]/20 text-xs space-y-1.5">
              <div className="flex items-center gap-1.5 text-[#B45309] font-extrabold uppercase tracking-wider text-[11px] font-serif">
                <AlertTriangle className="w-4 h-4" />
                <span>Important Context</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-[#334155] dark:text-slate-300 text-xs font-sans">
                {result.context.map((ctx, idx) => (
                  <li key={idx}>{ctx}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* 5. Media Forensics Quick Snapshot if Attached */}
        {result.media_forensics && (
          <section id="section-media-forensics" className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#172033] dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5 font-serif">
                <AlertOctagon className="w-4 h-4 text-[#0F766E]" />
                {isTextImageReading(result.imageText) && result.media_forensics.assessment === 'Likely Authentic'
                  ? 'Image checks: no sign of AI generation'
                  : `Media Forensics: ${result.media_forensics.assessment}`}
              </span>
              {onInspectMedia && (
                <button
                  onClick={onInspectMedia}
                  className="text-xs text-[#0F766E] hover:underline font-bold cursor-pointer"
                >
                  Inspect Media Details &rarr;
                </button>
              )}
            </div>

            {isTextImageReading(result.imageText) && (
              <p className="text-[11px] text-[#475569] dark:text-slate-400">
                This image is mostly text. These checks only show whether the picture was AI-generated or edited, not whether its text is
                true. The verdict above is about the text.
              </p>
            )}
            {result.media_forensics.imagePipeline ? (
              <ImageSignalsPanel pipeline={result.media_forensics.imagePipeline} compact />
            ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700">
                <span className="text-[#64748B] text-[10px] block font-medium">ELA Unevenness:</span>
                <span className="font-mono font-bold text-[#172033] dark:text-slate-100">{result.media_forensics.elaScore !== undefined ? `${result.media_forensics.elaScore}/100` : '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700">
                <span className="text-[#64748B] text-[10px] block font-medium">AI-Generated (AI estimate):</span>
                <span className="font-mono font-bold text-[#172033] dark:text-slate-100">{result.media_forensics.aiGeneratedProbability !== undefined ? `${result.media_forensics.aiGeneratedProbability}%` : '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700">
                <span className="text-[#64748B] text-[10px] block font-medium">EXIF Metadata:</span>
                <span className="font-mono font-bold text-[#172033] dark:text-slate-100">{result.media_forensics.exifData?.metadataIntegrity || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700">
                <span className="text-[#64748B] text-[10px] block font-medium">Reverse Image Search:</span>
                <span className="font-mono font-bold text-[#172033] dark:text-slate-100">Not performed</span>
              </div>
            </div>
            )}
          </section>
        )}

        {/* 6. Source Assessment & Publisher Reliability */}
        <section id="section-source-assessment" className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/60 border border-[#E2E5E9] dark:border-slate-800 space-y-2">
          <h4 className="text-xs font-extrabold text-[#172033] dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5 font-serif">
            <Building className="w-4 h-4 text-[#0F766E]" />
            Source Assessment
          </h4>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-bold text-[#172033] dark:text-slate-200">{result.source_assessment.publisher}</span>
              <p className="text-[#64748B] dark:text-slate-400 text-xs mt-0.5">{result.source_assessment.reason}</p>
            </div>
            <span
              className={`px-2.5 py-1 rounded text-xs font-bold uppercase tracking-wider ${
                result.source_assessment.quality === 'HIGH'
                  ? 'bg-[#15803D]/15 text-[#15803D] border border-[#15803D]/30'
                  : result.source_assessment.quality === 'MEDIUM'
                  ? 'bg-[#B45309]/15 text-[#B45309] border border-[#B45309]/30'
                  : 'bg-[#B91C1C]/15 text-[#B91C1C] border border-[#B91C1C]/30'
              }`}
            >
              Assessment: {result.source_assessment.quality} Quality
            </span>
          </div>
        </section>

        {/* 7. Verification Rationale */}
        <section id="section-verification-rationale" className="space-y-2">
          <h4 className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 font-serif">
            <BookOpen className="w-4 h-4 text-[#0F766E]" />
            Verification Rationale
          </h4>
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[#334155] dark:text-slate-200 text-xs sm:text-sm leading-relaxed font-sans">
            {result.ai_explanation}
          </div>
        </section>

        {/* 8. Limitations & Boundaries */}
        <section id="section-limitations" className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/40 border border-[#E2E5E9] dark:border-slate-800 text-xs space-y-1.5">
          <div className="flex items-center gap-1.5 text-[#64748B] font-bold text-[11px] uppercase tracking-wider">
            <Info className="w-3.5 h-3.5 text-[#64748B]" />
            <span>Analytical Limitations</span>
          </div>
          <ul className="text-xs text-[#64748B] dark:text-slate-400 space-y-1 list-disc list-inside">
            {result.limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </section>

        {/* 9. Sources Reviewed */}
        <section id="section-sources" className="space-y-2 pt-2 border-t border-[#E2E5E9] dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5 font-serif">
              <ExternalLink className="w-4 h-4 text-[#0F766E]" />
              Sources Reviewed ({result.sources.length})
            </h4>
            <span className="text-[10px] text-[#0F766E] font-medium">Click source to check live feed</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {result.sources.map((src, idx) => {
              const profile = profileForCitation(src.url, src.publisher, idx);

              return (
                <div
                  key={idx}
                  onClick={() => profile && setSelectedSourceAudit(profile)}
                  className="p-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-[#F8F7F3] border border-[#E2E5E9] dark:border-slate-800 hover:border-[#0F766E]/40 text-xs transition flex items-center justify-between group shadow-sm cursor-pointer"
                >
                  <div className="space-y-0.5">
                    <span className="font-bold text-[#172033] dark:text-slate-200 group-hover:text-[#0F766E] block">
                      {src.title}
                    </span>
                    <span className="text-[11px] text-[#64748B]">
                      {src.publisher} &bull; {src.type}
                    </span>
                  </div>
                  <span className="text-[10px] px-2 py-1 rounded bg-[#0F766E]/10 text-[#0F766E] font-bold shrink-0 ml-2 group-hover:bg-[#0F766E] group-hover:text-white transition">
                    Audit Feed &rarr;
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Footer Disclaimer */}
        <div className="pt-2 text-center border-t border-[#E2E5E9] dark:border-slate-800">
          <p className="text-[11px] text-[#64748B] font-medium">
            {result.safetyDisclaimer} &bull; Evaluated by TruthCheck Verification Engine
          </p>
        </div>
      </div>

      {/* Source Detail Modal from Claim Context */}
      {selectedSourceAudit && (
        <SourceDetailModal
          source={selectedSourceAudit}
          initialClaim={result.claim}
          onClose={() => setSelectedSourceAudit(null)}
        />
      )}
    </div>
  );
};

/**
 * Curated profile for a cited source, matched by the URL's hostname (the domain or a subdomain of it).
 * Any other site gets a bare profile with no invented facts; the modal then shows only its real usage.
 */
function profileForCitation(url: string, publisher: string, idx: number): SourceProfile | null {
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
  const curated = CURATED_SOURCES.find((p) => host === p.domain || host.endsWith(`.${p.domain}`));
  return curated ?? { id: `src-seen-${idx}`, publisher: publisher || host, domain: host, sourceType: 'Seen in Verifications' };
}

/** Readable source type. It is the AI's classification of the source, so it is labelled as such. */
function tierLabel(tier: string | undefined): string {
  switch (tier) {
    case 'TIER_1_PRIMARY':
      return 'AI-classified: primary source';
    case 'TIER_2_REPUTABLE_FACTCHECK':
      return 'AI-classified: fact-checker';
    case 'TIER_3_SECONDARY':
      return 'AI-classified: secondary source';
    case 'TIER_4_UNVERIFIED':
      return 'AI-classified: unverified source';
    default:
      return 'Source type not classified';
  }
}

/** Fact-checker evidence is recognised from TruthCheck's curated list (server/factCheckers.ts); other tiers come from the AI. */
const EvidenceSourceType: React.FC<{ ev: EvidenceItem }> = ({ ev }) =>
  ev.factChecker ? (
    <span className="text-[#64748B] font-medium" title="Recognised from TruthCheck's list of fact-checkers and official sources">
      {ev.factCheckerKind === 'official' ? 'Official statement' : 'Fact-check article'}
    </span>
  ) : (
    <span className="text-[#64748B] font-medium" title="Source type as classified by the AI">
      {tierLabel(ev.sourceTier)}
    </span>
  );

const FactCheckerBadge: React.FC<{ ev: EvidenceItem }> = ({ ev }) => (
  <span
    className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#0F766E]/10 text-[#0F766E] dark:text-teal-300 border border-[#0F766E]/20"
    title={
      ev.factCheckerKind === 'official'
        ? `${ev.factChecker} is an official government source: it states the government's position, it is not an independent fact-check`
        : `${ev.factChecker} is on TruthCheck's list of fact-checking organisations`
    }
  >
    {ev.factCheckerKind === 'official' ? 'Official (Govt. of India)' : ev.factCheckerRegion === 'IN' ? 'Indian fact-checker' : 'Fact-checker'}
  </span>
);
