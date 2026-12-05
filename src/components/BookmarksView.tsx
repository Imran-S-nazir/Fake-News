import React, { useState } from 'react';
import { Bookmark, Search, Trash2, ExternalLink, RefreshCw, StickyNote } from 'lucide-react';
import { BookmarkedVerification, Verdict } from '../types';
import { VerificationResultCard } from './VerificationResultCard';
import { useBookmarks } from '../context/BookmarksContext';

interface BookmarksViewProps {
  onGoToVerify: () => void;
}

const getVerdictBadge = (verdict: Verdict) => {
  switch (verdict) {
    case 'LIKELY TRUE':
      return 'bg-[#15803D]/10 text-[#15803D] border-[#15803D]/30';
    case 'LIKELY FALSE':
    case 'MANIPULATED MEDIA':
      return 'bg-[#B91C1C]/10 text-[#B91C1C] border-[#B91C1C]/30';
    case 'MISLEADING':
      return 'bg-[#B45309]/10 text-[#B45309] border-[#B45309]/30';
    default:
      return 'bg-[#475569]/10 text-[#475569] border-[#475569]/30';
  }
};

const formatDate = (value?: string) => {
  if (!value || Number.isNaN(Date.parse(value))) return '';
  const d = new Date(value);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

export const BookmarksView: React.FC<BookmarksViewProps> = ({ onGoToVerify }) => {
  const { bookmarks, isLoading, remove, refresh } = useBookmarks();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVerdictFilter, setSelectedVerdictFilter] = useState<string>('All');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const q = searchQuery.trim().toLowerCase();
  const filtered = bookmarks.filter((item) => {
    const matchesSearch =
      !q ||
      (item.claim || '').toLowerCase().includes(q) ||
      (item.summary || '').toLowerCase().includes(q) ||
      (item.notes || '').toLowerCase().includes(q);
    const matchesVerdict = selectedVerdictFilter === 'All' || item.verdict === selectedVerdictFilter;
    return matchesSearch && matchesVerdict;
  });

  // Look the selected item up live so it disappears if it is un-saved from inside the card
  const selected: BookmarkedVerification | undefined = bookmarks.find((b) => b.id === selectedId);

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    setError('');
    if (!(await remove(id))) setError('Could not remove the bookmark. Please try again.');
    setRemovingId(null);
  };

  return (
    <div id="bookmarks-page" className="max-w-5xl mx-auto space-y-6 py-4 font-sans">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-[#0F766E]" />
            <h2 className="text-2xl font-extrabold text-[#172033] dark:text-white font-serif">Saved Analyses</h2>
          </div>
          <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-1">
            Fact-checks you bookmarked with the Save button on a result.
          </p>
        </div>
        <button
          onClick={() => refresh()}
          disabled={isLoading}
          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-rose-950/30 border border-red-200 dark:border-rose-900/40 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {selected ? (
        <div className="space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider">Viewing Saved Analysis</span>
            <button onClick={() => setSelectedId(null)} className="text-xs text-[#0F766E] hover:underline font-bold cursor-pointer">
              &larr; Back to Saved List
            </button>
          </div>
          {selected.notes && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/30 text-xs text-amber-900 dark:text-amber-200 flex gap-2">
              <StickyNote className="w-4 h-4 shrink-0" />
              <span>{selected.notes}</span>
            </div>
          )}
          <VerificationResultCard result={selected} />
        </div>
      ) : (
        <>
          {/* Search & Verdict Filter Bar */}
          {bookmarks.length > 0 && (
            <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 border border-[#E2E5E9] dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-[#64748B]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search saved claims, summaries and notes..."
                  className="w-full bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-3.5 py-1.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[#64748B] font-semibold hidden sm:inline">Verdict:</span>
                {['All', 'LIKELY TRUE', 'LIKELY FALSE', 'MISLEADING', 'MANIPULATED MEDIA'].map((v) => (
                  <button
                    key={v}
                    onClick={() => setSelectedVerdictFilter(v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                      selectedVerdictFilter === v
                        ? 'bg-[#0F766E] text-white shadow-sm'
                        : 'bg-[#F8F7F3] dark:bg-slate-900 text-[#64748B] hover:text-[#172033]'
                    }`}
                  >
                    {v === 'MANIPULATED MEDIA' ? 'Manipulated' : v}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3">
            {isLoading && bookmarks.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-[#0F766E]" />
                <p>Loading your saved analyses...</p>
              </div>
            ) : bookmarks.length === 0 ? (
              <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-12 text-center space-y-2 border border-[#E2E5E9] dark:border-slate-800 shadow-sm">
                <Bookmark className="w-8 h-8 mx-auto text-[#94A3B8] mb-2" />
                <h4 className="text-sm font-bold text-[#172033] dark:text-slate-200 font-serif">No Saved Analyses Yet</h4>
                <p className="text-xs text-[#64748B]">
                  Press <strong>Save</strong> on any verification result and it will appear here.
                </p>
                <button
                  onClick={onGoToVerify}
                  className="mt-2 px-3.5 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-bold transition cursor-pointer"
                >
                  Verify a Claim
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-10 text-center text-xs text-[#64748B] border border-[#E2E5E9] dark:border-slate-800">
                No saved analyses match your search or filter.
              </div>
            ) : (
              filtered.map((item) => (
                <div
                  key={item.bookmarkId || item.id}
                  className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 sm:p-5 border border-[#E2E5E9] dark:border-slate-800 hover:border-slate-300 transition flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 group shadow-sm"
                >
                  <div onClick={() => setSelectedId(item.id)} className="flex-1 min-w-0 space-y-1.5 cursor-pointer">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded border ${getVerdictBadge(item.verdict)}`}>
                        {item.verdict}
                      </span>
                      {item.confidence && (
                        <span className="text-[11px] text-[#64748B] font-semibold">Confidence: {item.confidence}</span>
                      )}
                      {formatDate(item.bookmarkedAt) && (
                        <span className="text-[10px] text-[#94A3B8]">&bull; Saved {formatDate(item.bookmarkedAt)}</span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-[#172033] dark:text-slate-100 group-hover:text-[#0F766E] transition line-clamp-1 font-serif">
                      "{item.claim}"
                    </h4>
                    <p className="text-xs text-[#64748B] dark:text-slate-400 line-clamp-2 leading-relaxed">{item.summary}</p>
                    {item.notes && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-1 line-clamp-1">
                        <StickyNote className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>{item.notes}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                    <button
                      onClick={() => setSelectedId(item.id)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 hover:bg-slate-100 text-[#0F766E] text-xs font-bold border border-[#E2E5E9] dark:border-slate-700 transition flex items-center gap-1 cursor-pointer shadow-sm"
                    >
                      <span>View Report</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => handleRemove(item.id)}
                      disabled={removingId === item.id}
                      className="p-1.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 hover:bg-red-50 text-[#64748B] hover:text-[#B91C1C] border border-[#E2E5E9] dark:border-slate-800 transition cursor-pointer disabled:opacity-50"
                      title="Remove from saved"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};
