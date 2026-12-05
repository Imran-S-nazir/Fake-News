import React, { useState } from 'react';
import {
  Share2,
  Twitter,
  MessageCircle,
  Globe2,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ChevronRight,
  Filter,
  Layers,
  Sparkles,
  RefreshCw,
  Search,
} from 'lucide-react';
import { SocialPost, Verdict, VerificationResult } from '../types';
import { scanSocialPost } from '../services/apiClient';

export const SocialScannerView: React.FC = () => {
  const [selectedPlatform, setSelectedPlatform] = useState<string>('All');
  const [activePostResult, setActivePostResult] = useState<VerificationResult | null>(null);
  const [customScanText, setCustomScanText] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  // Only posts the user scanned in this session; there is no live social-media feed.
  const [posts, setPosts] = useState<SocialPost[]>([]);

  const getBadgeVisual = (verdict: Verdict) => {
    switch (verdict) {
      case 'LIKELY TRUE':
        return {
          pill: 'bg-[#15803D]/10 text-[#15803D] border-[#15803D]/30 hover:bg-[#15803D]/20',
          dot: 'bg-[#15803D]',
          text: 'Likely True',
        };
      case 'LIKELY FALSE':
        return {
          pill: 'bg-[#B91C1C]/10 text-[#B91C1C] border-[#B91C1C]/30 hover:bg-[#B91C1C]/20',
          dot: 'bg-[#B91C1C]',
          text: 'Likely False',
        };
      case 'MANIPULATED MEDIA':
        return {
          pill: 'bg-[#B91C1C]/10 text-[#B91C1C] border-[#B91C1C]/30 hover:bg-[#B91C1C]/20',
          dot: 'bg-[#B91C1C]',
          text: 'Manipulated Media',
        };
      case 'PARTIALLY TRUE':
        return {
          pill: 'bg-[#B45309]/10 text-[#B45309] border-[#B45309]/30 hover:bg-[#B45309]/20',
          dot: 'bg-[#B45309]',
          text: 'Partially True',
        };
      case 'OPINION':
      case 'SATIRE':
        return {
          pill: 'bg-[#6D28D9]/10 text-[#6D28D9] border-[#6D28D9]/30 hover:bg-[#6D28D9]/20',
          dot: 'bg-[#6D28D9]',
          text: verdict === 'OPINION' ? 'Opinion' : 'Satire',
        };
      case 'UNVERIFIED':
        return {
          pill: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-400/40 hover:bg-slate-500/20',
          dot: 'bg-slate-500',
          text: 'Unverified',
        };
      case 'MISLEADING':
      default:
        return {
          pill: 'bg-[#B45309]/10 text-[#B45309] border-[#B45309]/30 hover:bg-[#B45309]/20',
          dot: 'bg-[#B45309]',
          text: 'Misleading',
        };
    }
  };

  const handleScanCustomText = async () => {
    const text = customScanText.trim();
    if (!text || isScanning) return;
    setIsScanning(true);
    setScanError(null);

    try {
      const { result } = await scanSocialPost(text, 'Web');
      const newPost: SocialPost = {
        id: `post-${Date.now()}`,
        platform: 'Web',
        author: 'Scanned Post',
        handle: '@you',
        avatar: `https://api.dicebear.com/7.x/initials/svg?seed=Scan&backgroundColor=0f766e`,
        content: text,
        timestamp: 'Just now',
        likes: 0,
        reposts: 0,
        detectedClaim: result.claim,
        verdictBadge: result.verdict,
        confidence: result.confidence,
        verificationResult: result,
      };
      setPosts((prev) => [newPost, ...prev]);
      setCustomScanText('');
      setSelectedPlatform('All');
      setActivePostResult(result);
    } catch (err: any) {
      setScanError(err.message || 'Scan failed. Please try again.');
    } finally {
      setIsScanning(false);
    }
  };

  const filteredPosts =
    selectedPlatform === 'All'
      ? posts
      : posts.filter((p) => p.platform.toLowerCase() === selectedPlatform.toLowerCase());

  return (
    <div id="social-scanner-page" className="max-w-6xl mx-auto space-y-8 py-4 font-sans">
      {/* Page Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F766E]/10 border border-[#0F766E]/20 text-[#0F766E] text-xs font-semibold">
          <Share2 className="w-3.5 h-3.5" />
          <span>Stream Verification & Feed Inspector</span>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Social Stream Fact-Checking
        </h2>
        <p className="text-sm text-[#334155] dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
          Inspect circulating social claims, viral posts, and headlines with inline evidence verification badges.
        </p>
      </div>

      {/* Extension Simulator Bar */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#172033] dark:text-slate-200">
            <span>Paste a post below to check it. TruthCheck is not connected to any social media feed.</span>
          </div>
        </div>

        {/* Scan Custom Post Input */}
        <div className="flex gap-2">
          <input
            type="text"
            value={customScanText}
            onChange={(e) => setCustomScanText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleScanCustomText()}
            placeholder="Paste any social post or headline to inspect..."
            className="flex-1 bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
          />
          <button
            onClick={handleScanCustomText}
            disabled={isScanning}
            className="px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
          >
            {isScanning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>{isScanning ? 'Inspecting...' : 'Test Post'}</span>
          </button>
        </div>
        {scanError && <p className="text-xs text-red-600 dark:text-rose-400">{scanError}</p>}
      </div>

      {/* Main Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Social Media Stream */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between text-xs font-bold text-[#64748B]">
            <span>Detected Claims ({filteredPosts.length})</span>
            <span className="text-[11px] text-[#0F766E]">Click any badge for evidence breakdown</span>
          </div>

          <div className="space-y-3">
            {filteredPosts.length === 0 && (
              <p className="py-10 px-4 text-center text-xs text-[#64748B] bg-white dark:bg-[#1E293B] rounded-2xl border border-[#E2E5E9] dark:border-slate-800">
                No posts checked yet. Posts you check in this session appear here.
              </p>
            )}
            {filteredPosts.map((post) => {
              const badge = getBadgeVisual(post.verdictBadge);
              const isSelected = activePostResult?.id === post.verificationResult.id;

              return (
                <div
                  key={post.id}
                  className={`bg-white dark:bg-[#1E293B] rounded-2xl p-5 border transition-all shadow-sm ${
                    isSelected
                      ? 'border-[#0F766E] ring-1 ring-[#0F766E]'
                      : 'border-[#E2E5E9] dark:border-slate-800 hover:border-slate-300'
                  }`}
                >
                  {/* Post Author Header */}
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={post.avatar}
                        alt={post.author}
                        className="w-9 h-9 rounded-full object-cover border border-[#E2E5E9]"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-xs text-[#172033] dark:text-slate-100 font-serif">{post.author}</span>
                          <span className="text-[11px] text-[#64748B] font-mono">{post.handle}</span>
                        </div>
                        <span className="text-[10px] text-[#64748B]">{post.platform} &bull; {post.timestamp}</span>
                      </div>
                    </div>

                    {/* Inline Verification Badge */}
                    <button
                      id={`badge-btn-${post.id}`}
                      onClick={() => setActivePostResult(post.verificationResult)}
                      className={`px-3 py-1 rounded-lg border text-xs font-extrabold transition flex items-center gap-1.5 shadow-sm cursor-pointer ${badge.pill}`}
                      title="Click to open TruthCheck Evidence Panel"
                    >
                      <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
                      <span>{post.verdictBadge}</span>
                      <ChevronRight className="w-3.5 h-3.5 ml-0.5 opacity-70" />
                    </button>
                  </div>

                  {/* Post Content */}
                  <p className="text-xs sm:text-sm text-[#334155] dark:text-slate-200 leading-relaxed mb-3 font-sans">
                    {post.content}
                  </p>

                  {/* Detected Claim Snippet Callout */}
                  <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[11px] flex items-center justify-between text-[#64748B]">
                    <span className="truncate pr-2">
                      <strong className="text-[#172033] dark:text-slate-200">Claim:</strong> {post.detectedClaim}
                    </span>
                    <button
                      onClick={() => setActivePostResult(post.verificationResult)}
                      className="text-[#0F766E] hover:underline shrink-0 font-bold"
                    >
                      Review Evidence &rarr;
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Evidence Inspector Panel */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 space-y-4 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#E2E5E9] dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#0F766E]/10 text-[#0F766E] flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-[#172033] dark:text-slate-100 font-serif">Evidence Inspector</h4>
                  <span className="text-[10px] text-[#64748B]">Verified Record Summary</span>
                </div>
              </div>
            </div>

            {activePostResult ? (
              <div className="space-y-4 text-xs animate-fadeIn font-sans">
                {/* Verdict Header */}
                <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1">
                  <span className="text-[10px] font-bold text-[#64748B] uppercase tracking-wider block">Verdict</span>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-extrabold text-[#172033] dark:text-white font-serif">{activePostResult.verdict}</span>
                    <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded bg-[#0F766E]/10 text-[#0F766E]">
                      Confidence: {activePostResult.confidence}
                    </span>
                  </div>
                </div>

                {/* Claim */}
                <div>
                  <span className="text-[11px] font-bold text-[#64748B] block mb-1">Submitted Claim:</span>
                  <p className="p-3 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[#172033] dark:text-slate-200 font-serif font-bold text-xs leading-snug">
                    "{activePostResult.claim}"
                  </p>
                </div>

                {/* Verification Summary */}
                <div>
                  <span className="text-[11px] font-bold text-[#64748B] block mb-1">Verification Summary:</span>
                  <p className="text-[#334155] dark:text-slate-300 leading-relaxed text-xs">
                    {activePostResult.summary}
                  </p>
                </div>

                {/* Authoritative Sources */}
                <div className="space-y-2">
                  <span className="text-[11px] font-bold text-[#64748B] block">Sources Reviewed:</span>
                  {activePostResult.sources.map((src, idx) => (
                    <a
                      key={idx}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="p-2.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 hover:bg-slate-100 border border-[#E2E5E9] dark:border-slate-800 hover:border-[#0F766E]/40 text-[#334155] dark:text-slate-300 flex items-center justify-between group shadow-sm"
                    >
                      <div>
                        <span className="font-bold text-[#172033] dark:text-slate-200 group-hover:text-[#0F766E] block truncate max-w-[220px]">
                          {src.title}
                        </span>
                        <span className="text-[10px] text-[#64748B]">{src.publisher}</span>
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#0F766E] shrink-0" />
                    </a>
                  ))}
                </div>

                {/* Footer */}
                <div className="pt-2 border-t border-[#E2E5E9] dark:border-slate-800 text-[10px] text-[#64748B]">
                  Evaluated against primary records and accredited fact-checking standards.
                </div>
              </div>
            ) : (
              <div className="p-8 text-center space-y-2 text-[#64748B]">
                <Search className="w-8 h-8 mx-auto text-[#94A3B8] mb-2" />
                <p className="text-xs font-bold text-[#172033] dark:text-slate-200">Select any claim badge</p>
                <p className="text-[11px]">
                  Clicking the verdict badge on any post displays the evidence report here.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
