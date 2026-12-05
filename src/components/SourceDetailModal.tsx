import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ExternalLink,
  Award,
  Globe,
  Clock,
  ShieldCheck,
  Search,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Newspaper,
  BookOpen,
  Calendar,
  FileText,
  HelpCircle,
} from 'lucide-react';
import { SourceProfile, SourceUsage, SourceArticle, SourceArticlesStatus, SourceClaimVerification, SourceClaimVerificationStatus } from '../types';
import { IFCN_SIGNATORIES_URL } from '../data/knowledgeBase';
import { SourceUsagePanel } from './SourceUsagePanel';

const EMPTY_ARTICLES_TEXT: Record<SourceArticlesStatus, string> = {
  ok: 'No recent articles found for this domain.',
  no_results: 'The live news feed returned no recent articles for this domain.',
  not_configured: 'The live news feed is not configured on this server, so no articles can be shown.',
  unavailable: 'The live news feed could not be reached. Try again later.',
  invalid_domain: 'This source does not have a valid domain to look up.',
};
import { fetchSourceArticles, verifyClaimBySource, fetchSourceIntelligence } from '../services/apiClient';

interface SourceDetailModalProps {
  source: SourceProfile | null;
  /** Real usage counts; fetched from the server when not supplied. */
  usage?: SourceUsage;
  onClose: () => void;
  initialClaim?: string;
}

export const SourceDetailModal: React.FC<SourceDetailModalProps> = ({
  source,
  usage: usageProp,
  onClose,
  initialClaim = '',
}) => {
  const [usage, setUsage] = useState<SourceUsage | null>(usageProp ?? null);
  const [usageError, setUsageError] = useState(false);

  useEffect(() => {
    if (!source || usageProp) {
      setUsage(usageProp ?? null);
      return;
    }
    let isMounted = true;
    setUsage(null);
    setUsageError(false);
    fetchSourceIntelligence()
      .then((all) => {
        if (!isMounted) return;
        const match = all.find((s) => s.domain === source.domain);
        // A domain never cited in a real verification simply has zero usage
        setUsage(
          match?.usage ?? {
            citedIn: 0,
            supportingEvidence: 0,
            contradictingEvidence: 0,
            claimVerdicts: { verified: 0, false: 0, misleading: 0, unverified: 0 },
            lastCitedAt: null,
          }
        );
      })
      .catch(() => isMounted && setUsageError(true));
    return () => {
      isMounted = false;
    };
  }, [source, usageProp]);

  const [activeTab, setActiveTab] = useState<'articles' | 'claimCheck' | 'overview'>('articles');
  const [articles, setArticles] = useState<SourceArticle[]>([]);
  const [isLoadingArticles, setIsLoadingArticles] = useState(false);
  const [articlesStatus, setArticlesStatus] = useState<SourceArticlesStatus | null>(null);
  const [articlesMessage, setArticlesMessage] = useState('');

  // Claim verification state
  const [claimQuery, setClaimQuery] = useState(initialClaim || 'Government direct cash transfer relief notification');
  const [isCheckingClaim, setIsCheckingClaim] = useState(false);
  const [claimResult, setClaimResult] = useState<{
    hasVerified: boolean;
    verifications: SourceClaimVerification[];
    status?: SourceClaimVerificationStatus;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (!source) return;

    let isMounted = true;
    const loadArticles = async () => {
      setIsLoadingArticles(true);
      try {
        const data = await fetchSourceArticles(source.domain, 8);
        if (isMounted) {
          setArticles(data.articles);
          setArticlesStatus(data.status);
          setArticlesMessage(data.message || '');
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) {
          setIsLoadingArticles(false);
        }
      }
    };

    loadArticles();

    return () => {
      isMounted = false;
    };
  }, [source]);

  if (!source) return null;

  const handleCheckClaim = async () => {
    if (!claimQuery.trim()) return;
    setIsCheckingClaim(true);
    try {
      const res = await verifyClaimBySource(claimQuery, source.domain);
      setClaimResult({
        hasVerified: res.hasVerified,
        verifications: res.verifications,
        status: res.status,
        message: res.message,
      });
    } catch (err) {
      console.error(err);
    } finally {
      setIsCheckingClaim(false);
    }
  };

  // Portal to <body>: an ancestor with a CSS transform (the page fade-in) would otherwise make "fixed" position
  // relative to the whole page, placing the dialog off-screen on long pages.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-fadeIn font-sans">
      <div className="bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 rounded-3xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="p-6 border-b border-[#E2E5E9] dark:border-slate-800 bg-[#F8F7F3]/80 dark:bg-slate-900/80 flex items-start justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-extrabold text-[#172033] dark:text-white font-serif">
                {source.publisher}
              </h3>
              <a
                href={`https://${source.domain}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-mono px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[#0F766E] hover:underline flex items-center gap-1"
              >
                <Globe className="w-3 h-3" />
                <span>{source.domain}</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
              {source.ifcnSignatory && (
                <a
                  href={IFCN_SIGNATORIES_URL}
                  target="_blank"
                  rel="noreferrer"
                  title="IFCN status expires and must be renewed. Check the official signatory list."
                  className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#0F766E]/10 text-[#0F766E] border border-[#0F766E]/30 flex items-center gap-1 hover:underline"
                >
                  <Award className="w-3 h-3" />
                  <span>IFCN Signatory</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400">
              {source.sourceType}
              {source.foundedYear ? ` • Founded ${source.foundedYear}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <span className="text-lg font-black font-mono text-[#0F766E] px-2.5 py-1 rounded-xl bg-[#0F766E]/10 border border-[#0F766E]/20">
                {usage ? usage.citedIn : usageError ? '—' : '…'}
              </span>
              <span className="text-[10px] text-[#64748B] block mt-1">Verifications citing it</span>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-[#E2E5E9] dark:border-slate-800 bg-[#F8F7F3] dark:bg-slate-900 px-6 gap-2 text-xs font-bold">
          <button
            onClick={() => setActiveTab('articles')}
            className={`py-3 px-3 border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'articles'
                ? 'border-[#0F766E] text-[#0F766E]'
                : 'border-transparent text-[#64748B] hover:text-[#172033]'
            }`}
          >
            <Newspaper className="w-4 h-4" />
            <span>Recent Articles ({articles.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('claimCheck')}
            className={`py-3 px-3 border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'claimCheck'
                ? 'border-[#0F766E] text-[#0F766E]'
                : 'border-transparent text-[#64748B] hover:text-[#172033]'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Check Claim by {source.publisher}</span>
          </button>

          <button
            onClick={() => setActiveTab('overview')}
            className={`py-3 px-3 border-b-2 transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'overview'
                ? 'border-[#0F766E] text-[#0F766E]'
                : 'border-transparent text-[#64748B] hover:text-[#172033]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Profile & Usage</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {/* TAB 1: Recent Articles (real NewsAPI results only) */}
          {activeTab === 'articles' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider">
                  Recent Coverage from {source.domain}
                </span>
                {!isLoadingArticles && articlesStatus === 'ok' && articles.length > 0 && (
                  <span className="text-[11px] text-[#0F766E] font-medium flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>Fetched from NewsAPI</span>
                  </span>
                )}
              </div>

              {isLoadingArticles ? (
                <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto text-[#0F766E]" />
                  <p>Fetching latest articles from {source.domain}...</p>
                </div>
              ) : articles.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-400 bg-[#F8F7F3] dark:bg-slate-900 rounded-2xl space-y-2">
                  <p>{EMPTY_ARTICLES_TEXT[articlesStatus || 'no_results'] || EMPTY_ARTICLES_TEXT.no_results}</p>
                  <a
                    href={`https://${source.domain}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#0F766E] font-semibold hover:underline"
                  >
                    <span>Visit {source.domain} directly</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {articles.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-2 flex flex-col justify-between hover:border-[#0F766E]/40 transition group"
                    >
                      <div className="space-y-1.5">
                        {item.publishedAt && !Number.isNaN(Date.parse(item.publishedAt)) && (
                          <span className="text-[10px] font-mono text-[#64748B] block">
                            {new Date(item.publishedAt).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                        )}
                        <h4 className="font-bold text-xs text-[#172033] dark:text-slate-100 group-hover:text-[#0F766E] transition line-clamp-2 leading-snug">
                          {item.title}
                        </h4>
                        <p className="text-[11px] text-[#64748B] dark:text-slate-400 line-clamp-2 leading-relaxed font-sans">
                          {item.description}
                        </p>
                      </div>

                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="pt-2 text-[11px] font-bold text-[#0F766E] hover:underline inline-flex items-center gap-1"
                      >
                        <span>Open Original Article</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Check Claim by Source */}
          {activeTab === 'claimCheck' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-3">
                <label className="text-xs font-bold text-[#172033] dark:text-slate-200 block">
                  Verify if <span className="text-[#0F766E]">{source.publisher}</span> has investigated a specific claim:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={claimQuery}
                    onChange={(e) => setClaimQuery(e.target.value)}
                    placeholder="Enter claim text, headline, or keywords..."
                    className="flex-1 bg-white dark:bg-slate-950 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-[#172033] dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#0F766E]"
                  />
                  <button
                    onClick={handleCheckClaim}
                    disabled={isCheckingClaim}
                    className="px-4 py-2 bg-[#0F766E] hover:bg-[#115E59] text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isCheckingClaim ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    <span>Check Coverage</span>
                  </button>
                </div>
              </div>

              {/* Verification Result Display */}
              {claimResult && (
                <div className="space-y-3">
                  {claimResult.hasVerified ? (
                    <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40 space-y-3">
                      <div className="flex items-center gap-2 text-[#15803D] dark:text-emerald-400 font-bold text-xs">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Yes! {source.publisher} has published fact-check coverage on this topic:</span>
                      </div>

                      <div className="space-y-2">
                        {claimResult.verifications.map((v, i) => (
                          <div
                            key={i}
                            className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-emerald-100 dark:border-slate-800 space-y-1 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                                Rating: {v.rating}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">{v.date}</span>
                            </div>
                            <h5 className="font-bold text-[#172033] dark:text-slate-100 pt-1">{v.title}</h5>
                            <a
                              href={v.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-[#0F766E] hover:underline inline-flex items-center gap-1 font-semibold"
                            >
                              <span>Read Fact-Check Article</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : claimResult.status && claimResult.status !== 'checked' ? (
                    <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                      <div>
                        <strong>Could not check {source.publisher}'s fact-checks.</strong>{' '}
                        {claimResult.message || 'The fact-check search did not run.'} This is not evidence either way.
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/30 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>No direct fact-check record found from {source.publisher}</strong> for this exact phrase. Check other accredited IFCN signatories or perform an open multi-source verification.
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Curated profile facts + real TruthCheck usage */}
          {activeTab === 'overview' && (
            <div className="space-y-4 text-xs">
              <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-2">
                <span className="font-bold text-[#172033] dark:text-slate-200 block font-serif">Profile</span>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[#334155] dark:text-slate-300">
                  <dt className="text-[#64748B]">Type</dt>
                  <dd>{source.sourceType}</dd>
                  {source.ownership && (
                    <>
                      <dt className="text-[#64748B]">Ownership</dt>
                      <dd>{source.ownership}</dd>
                    </>
                  )}
                  {source.foundedYear && (
                    <>
                      <dt className="text-[#64748B]">Founded</dt>
                      <dd>{source.foundedYear}</dd>
                    </>
                  )}
                  <dt className="text-[#64748B]">IFCN</dt>
                  <dd>
                    {source.ifcnSignatory === true
                      ? 'Listed as a signatory when this profile was curated. '
                      : source.ifcnSignatory === false
                      ? 'Not an IFCN signatory. '
                      : 'Not confirmed. '}
                    <a href={IFCN_SIGNATORIES_URL} target="_blank" rel="noreferrer" className="text-[#0F766E] font-semibold hover:underline">
                      Check the current IFCN list
                    </a>
                  </dd>
                </dl>
                {source.description && <p className="pt-1 leading-relaxed">{source.description}</p>}
                {!source.ownership && !source.foundedYear && !source.description && (
                  <p className="text-[#64748B] leading-relaxed">
                    This domain was seen in TruthCheck verifications but has no curated profile, so only usage data is shown.
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <span className="font-bold text-[#172033] dark:text-slate-200 block font-serif">TruthCheck usage</span>
                {usage ? (
                  <SourceUsagePanel source={{ publisher: source.publisher, domain: source.domain, usage }} compact />
                ) : (
                  <p className="text-[#64748B]">{usageError ? 'Usage data could not be loaded.' : 'Loading usage…'}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
