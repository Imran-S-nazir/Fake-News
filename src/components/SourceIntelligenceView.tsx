import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Search,
  Building,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  ShieldCheck,
  TrendingUp,
  Award,
  Layers,
  Info,
  Scale,
  FileCheck2,
  HelpCircle,
  Building2,
} from 'lucide-react';
import { XAxis, YAxis, Tooltip, ResponsiveContainer, AreaChart, Area } from 'recharts';
import { SourceIntelligenceEntry, VerificationStats } from '../types';
import { IFCN_SIGNATORIES_URL } from '../data/knowledgeBase';
import { fetchStats, fetchSourceIntelligence } from '../services/apiClient';
import { SourceDetailModal } from './SourceDetailModal';
import { SourceUsagePanel, formatDate } from './SourceUsagePanel';

export const SourceIntelligenceView: React.FC = () => {
  const [sources, setSources] = useState<SourceIntelligenceEntry[] | null>(null);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
  const [modalSource, setModalSource] = useState<SourceIntelligenceEntry | null>(null);
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('All');
  const [stats, setStats] = useState<VerificationStats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchStats()
      .then((data) => !cancelled && setStats(data))
      .catch((e: Error) => !cancelled && setStatsError(e.message || 'Could not load statistics'));
    fetchSourceIntelligence()
      .then((data) => !cancelled && setSources(data))
      .catch((e: Error) => !cancelled && setSourcesError(e.message || 'Could not load sources'));
    return () => {
      cancelled = true;
    };
  }, []);

  // Shows a placeholder while loading or on error, never an invented number
  const formatCount = (n: number | undefined) => (n === undefined ? (statsError ? '—' : '…') : n.toLocaleString('en-IN'));
  const trendHasData = !!stats?.monthly.some((m) => m.verified + m.false + m.misleading + m.unverified > 0);

  const allSources = sources ?? [];
  const query = searchQuery.trim().toLowerCase();
  const filteredSources = allSources.filter((s) => {
    const matchesSearch = !query || s.publisher.toLowerCase().includes(query) || s.domain.includes(query);
    const matchesType = selectedTypeFilter === 'All' || s.sourceType === selectedTypeFilter;
    return matchesSearch && matchesType;
  });
  const typeFilters = ['All', ...Array.from(new Set(allSources.map((s) => s.sourceType)))];
  const selected = allSources.find((s) => s.domain === selectedDomain) ?? allSources[0] ?? null;
  const citedSourceCount = allSources.filter((s) => s.usage.citedIn > 0).length;

  return (
    <div id="source-intelligence-page" className="max-w-6xl mx-auto space-y-8 py-4 font-sans">
      {/* Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F766E]/10 border border-[#0F766E]/20 text-[#0F766E] text-xs font-semibold">
          <Building2 className="w-3.5 h-3.5" />
          <span>Research Dashboard & Transparency Index</span>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Source Intelligence
        </h2>
        <p className="text-sm text-[#334155] dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
          Review the reliability and history of information sources.
        </p>
      </div>

      {/* Research Dashboard Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-1">
          <span className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider block">Claims Checked</span>
          <span className="text-2xl font-black text-[#172033] dark:text-white font-serif">{formatCount(stats?.totals.total)}</span>
          <span className="text-[10px] text-[#0F766E] font-semibold block">Total Evaluated</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-1">
          <span className="text-[11px] font-bold text-[#15803D] uppercase tracking-wider block">Verified Claims</span>
          <span className="text-2xl font-black text-[#15803D] font-serif">{formatCount(stats?.totals.verified)}</span>
          <span className="text-[10px] text-[#64748B] block">Likely True</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-1">
          <span className="text-[11px] font-bold text-[#B91C1C] uppercase tracking-wider block">False Claims</span>
          <span className="text-2xl font-black text-[#B91C1C] font-serif">{formatCount(stats?.totals.false)}</span>
          <span className="text-[10px] text-[#64748B] block">False / Manipulated Media</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-1">
          <span className="text-[11px] font-bold text-[#B45309] uppercase tracking-wider block">Misleading Claims</span>
          <span className="text-2xl font-black text-[#B45309] font-serif">{formatCount(stats?.totals.misleading)}</span>
          <span className="text-[10px] text-[#64748B] block">Misleading / Partially True</span>
        </div>

        <div className="col-span-2 sm:col-span-1 p-4 rounded-xl bg-white dark:bg-[#1E293B] border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-1">
          <span className="text-[11px] font-bold text-[#475569] uppercase tracking-wider block">Unverified / Other</span>
          <span className="text-2xl font-black text-[#475569] font-serif">{formatCount(stats?.totals.unverified)}</span>
          <span className="text-[10px] text-[#64748B] block">Unverified, Opinion, Satire</span>
        </div>
      </div>
      {statsError && (
        <p className="text-xs text-[#B45309] text-center -mt-4">Live statistics are unavailable right now: {statsError}</p>
      )}

      {/* Analytics Row: Verification Trends + Publisher Radar Profile */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Verification Trends Chart */}
        <div className="lg:col-span-7 bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E5E9] dark:border-slate-800 pb-2.5">
            <span className="text-xs font-bold text-[#172033] dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5 font-serif">
              <TrendingUp className="w-3.5 h-3.5 text-[#0F766E]" />
              Verification Trends & Breakdown
            </span>
            <span className="text-[11px] text-[#64748B]">Last 6 months</span>
          </div>

          <div className="h-56 w-full">
            {!stats || !trendHasData ? (
              <div className="h-full flex items-center justify-center text-xs text-[#64748B] text-center px-6">
                {statsError
                  ? 'Trend data could not be loaded.'
                  : !stats
                  ? 'Loading verification trends…'
                  : 'No claims have been verified in the last 6 months yet. Run a verification to start the trend.'}
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats.monthly} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <XAxis dataKey="label" stroke="#64748b" fontSize={10} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={10} allowDecimals={false} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#FFFFFF', borderColor: '#E2E5E9', borderRadius: '8px', fontSize: '11px', color: '#172033' }}
                />
                <Area type="monotone" dataKey="verified" stackId="1" stroke="#15803D" fill="#15803D" fillOpacity={0.2} name="Verified" />
                <Area type="monotone" dataKey="false" stackId="1" stroke="#B91C1C" fill="#B91C1C" fillOpacity={0.2} name="False" />
                <Area type="monotone" dataKey="misleading" stackId="1" stroke="#B45309" fill="#B45309" fillOpacity={0.2} name="Misleading" />
                <Area type="monotone" dataKey="unverified" stackId="1" stroke="#475569" fill="#475569" fillOpacity={0.2} name="Unverified / Other" />
              </AreaChart>
            </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Right: Selected source usage (real counts from verifications) */}
        <div className="lg:col-span-5 bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-3">
          {!selected ? (
            <div className="h-full min-h-[14rem] flex items-center justify-center text-xs text-[#64748B] text-center px-6">
              {sourcesError ? 'Source data could not be loaded.' : 'Loading sources…'}
            </div>
          ) : (
            <SourceUsagePanel source={selected} />
          )}
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 border border-[#E2E5E9] dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#64748B]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search publisher or domain (e.g. Reuters, PIB, WHO)..."
            className="w-full bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-3.5 py-1.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
          />
        </div>

        {/* Source Category Filters */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[#64748B] font-semibold hidden sm:inline">Category:</span>
          {typeFilters.map((t) => (
            <button
              key={t}
              onClick={() => setSelectedTypeFilter(t)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                selectedTypeFilter === t
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'bg-[#F8F7F3] dark:bg-slate-900 text-[#64748B] hover:text-[#172033]'
              }`}
            >
              {t === 'Fact-Checking Organization' ? 'Fact Checkers' : t === 'Academic / Scientific' ? 'Academic' : t}
            </button>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-[#64748B] -mt-4 px-1">
        {sources
          ? `${allSources.length} sources · ${citedSourceCount} cited in real verifications. Counts come from saved verifications; profile facts are curated by hand.`
          : sourcesError
          ? `Sources could not be loaded: ${sourcesError}`
          : 'Loading sources…'}
      </p>

      {/* Source Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredSources.map((source) => {
          const isSelected = selected?.domain === source.domain;
          const u = source.usage;

          return (
            <div
              key={source.id}
              onClick={() => setSelectedDomain(source.domain)}
              className={`bg-white dark:bg-[#1E293B] rounded-2xl p-5 border transition-all cursor-pointer space-y-3.5 shadow-sm flex flex-col ${
                isSelected
                  ? 'border-[#0F766E] ring-1 ring-[#0F766E]'
                  : 'border-[#E2E5E9] dark:border-slate-800 hover:border-slate-300'
              }`}
            >
              {/* Card Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-bold text-sm text-[#172033] dark:text-slate-100 hover:text-[#0F766E] transition font-serif break-words">
                    {source.publisher}
                  </h4>
                  <span className="text-[11px] text-[#64748B] font-mono break-all">{source.domain}</span>
                </div>
                <div className="text-right shrink-0">
                  <span
                    className={`text-xs font-extrabold px-2.5 py-0.5 rounded ${
                      u.citedIn > 0 ? 'bg-[#0F766E]/10 text-[#0F766E]' : 'bg-slate-100 dark:bg-slate-800 text-[#64748B]'
                    }`}
                  >
                    {u.citedIn}
                  </span>
                  <span className="text-[10px] text-[#64748B] block mt-0.5">{u.citedIn === 1 ? 'verification' : 'verifications'}</span>
                </div>
              </div>

              {/* Badges Row */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="px-2 py-0.5 rounded bg-[#F8F7F3] dark:bg-slate-800 text-[#334155] dark:text-slate-300 border border-[#E2E5E9] dark:border-slate-700 font-medium">
                  {source.sourceType}
                </span>
                {source.curated && (
                  <span className="px-2 py-0.5 rounded border border-[#E2E5E9] dark:border-slate-700 text-[#64748B] font-medium">
                    Curated profile
                  </span>
                )}
                {source.ifcnSignatory && (
                  <a
                    href={IFCN_SIGNATORIES_URL}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title="IFCN status expires and must be renewed. Check the official signatory list."
                    className="px-2 py-0.5 rounded bg-[#0F766E]/10 text-[#0F766E] border border-[#0F766E]/30 font-bold flex items-center gap-1 hover:underline"
                  >
                    <Award className="w-3 h-3" />
                    <span>IFCN Signatory</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                )}
              </div>

              {/* Facts and real usage */}
              <div className="text-xs space-y-1.5 pt-2 border-t border-[#E2E5E9] dark:border-slate-800">
                {source.foundedYear && (
                  <div className="flex justify-between gap-3 text-[#64748B] text-[11px]">
                    <span>Founded:</span>
                    <span className="text-[#172033] dark:text-slate-200 font-semibold">{source.foundedYear}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3 text-[#64748B] text-[11px]">
                  <span>Supporting evidence:</span>
                  <span className="text-[#15803D] font-semibold">{u.supportingEvidence}</span>
                </div>
                <div className="flex justify-between gap-3 text-[#64748B] text-[11px]">
                  <span>Contradicting evidence:</span>
                  <span className="text-[#B91C1C] font-semibold">{u.contradictingEvidence}</span>
                </div>
                <div className="flex justify-between gap-3 text-[#64748B] text-[11px]">
                  <span>Last cited:</span>
                  <span className="text-[#172033] dark:text-slate-200 font-semibold">{formatDate(u.lastCitedAt) ?? 'Never'}</span>
                </div>
              </div>

              {source.description && (
                <p className="text-[11px] text-[#64748B] leading-snug line-clamp-2 italic font-serif">{source.description}</p>
              )}

              {/* Action Button */}
              <div className="pt-2 mt-auto border-t border-[#E2E5E9] dark:border-slate-800 flex items-center justify-between">
                <span className="text-[10px] text-[#64748B]">Source Feed</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setModalSource(source);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#0F766E]/10 hover:bg-[#0F766E] text-[#0F766E] hover:text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Articles & Claims</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
        {sources && filteredSources.length === 0 && (
          <p className="col-span-full text-center text-xs text-[#64748B] py-8">No sources match this search.</p>
        )}
      </div>

      {/* Selected Publisher Detail Modal */}
      {modalSource && (
        <SourceDetailModal
          source={modalSource}
          usage={modalSource.usage}
          onClose={() => setModalSource(null)}
        />
      )}
    </div>
  );
};


