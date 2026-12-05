import React, { useState } from 'react';
import {
  History,
  Search,
  Trash2,
  ExternalLink,
  ShieldCheck,
} from 'lucide-react';
import { VerificationResult, Verdict } from '../types';
import { VerificationResultCard } from './VerificationResultCard';

interface HistoryViewProps {
  history: VerificationResult[];
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  history,
  onDeleteItem,
  onClearAll,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVerdictFilter, setSelectedVerdictFilter] = useState<string>('All');
  const [selectedResult, setSelectedResult] = useState<VerificationResult | null>(null);

  const filteredHistory = history.filter((item) => {
    const matchesSearch =
      item.claim.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.summary.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesVerdict =
      selectedVerdictFilter === 'All' || item.verdict === selectedVerdictFilter;
    return matchesSearch && matchesVerdict;
  });

  const getVerdictBadge = (verdict: Verdict) => {
    switch (verdict) {
      case 'LIKELY TRUE':
        return 'bg-[#15803D]/10 text-[#15803D] border-[#15803D]/30';
      case 'LIKELY FALSE':
        return 'bg-[#B91C1C]/10 text-[#B91C1C] border-[#B91C1C]/30';
      case 'MANIPULATED MEDIA':
        return 'bg-[#B91C1C]/10 text-[#B91C1C] border-[#B91C1C]/30';
      case 'MISLEADING':
      default:
        return 'bg-[#B45309]/10 text-[#B45309] border-[#B45309]/30';
    }
  };

  return (
    <div id="history-page" className="max-w-5xl mx-auto space-y-6 py-4 font-sans">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[#0F766E]" />
            <h2 className="text-2xl font-extrabold text-[#172033] dark:text-white font-serif">Verification Archive</h2>
          </div>
          <p className="text-xs sm:text-sm text-[#64748B] dark:text-slate-400 mt-1">
            Search, review and delete your previous fact-checks.
          </p>
        </div>

        {history.length > 0 && (
          <button
            onClick={onClearAll}
            className="px-3 py-1.5 rounded-lg bg-red-50 dark:bg-rose-950/40 hover:bg-red-100 text-[#B91C1C] border border-red-200 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Purge Archive</span>
          </button>
        )}
      </div>

      {/* Search & Verdict Filter Bar */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 border border-[#E2E5E9] dark:border-slate-800 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#64748B]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search claims in history archive..."
            className="w-full bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-3.5 py-1.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
          />
        </div>

        {/* Filter by Verdict */}
        <div className="flex items-center gap-1.5 text-xs">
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

      {/* Selected Item Modal / Detail View */}
      {selectedResult && (
        <div className="space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider">
              Viewing Archived Verification Report
            </span>
            <button
              onClick={() => setSelectedResult(null)}
              className="text-xs text-[#0F766E] hover:underline font-bold"
            >
              &larr; Back to Archive List
            </button>
          </div>
          <VerificationResultCard result={selectedResult} />
        </div>
      )}

      {/* History Items List */}
      {!selectedResult && (
        <div className="space-y-3">
          {filteredHistory.length === 0 ? (
            <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-12 text-center space-y-2 border border-[#E2E5E9] dark:border-slate-800 shadow-sm">
              <History className="w-8 h-8 mx-auto text-[#94A3B8] mb-2" />
              <h4 className="text-sm font-bold text-[#172033] dark:text-slate-200 font-serif">No Verification Records Found</h4>
              <p className="text-xs text-[#64748B]">
                Run a new fact-check in the Verify tab to populate your historical archive.
              </p>
            </div>
          ) : (
            filteredHistory.map((item) => (
              <div
                key={item.id}
                className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 sm:p-5 border border-[#E2E5E9] dark:border-slate-800 hover:border-slate-300 transition flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 group shadow-sm"
              >
                <div
                  onClick={() => setSelectedResult(item)}
                  className="flex-1 space-y-1.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded border ${getVerdictBadge(item.verdict)}`}>
                      {item.verdict}
                    </span>
                    <span className="text-[11px] text-[#64748B] font-semibold">
                      Confidence Level: {item.confidence}
                    </span>
                    <span className="text-[10px] text-[#94A3B8]">
                      &bull; {new Date(item.timestamp).toLocaleDateString()} {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>

                  <h4 className="text-sm font-bold text-[#172033] dark:text-slate-100 group-hover:text-[#0F766E] transition line-clamp-1 font-serif">
                    "{item.claim}"
                  </h4>

                  <p className="text-xs text-[#64748B] dark:text-slate-400 line-clamp-2 leading-relaxed font-sans">
                    {item.summary}
                  </p>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  <button
                    onClick={() => setSelectedResult(item)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 hover:bg-slate-100 text-[#0F766E] text-xs font-bold border border-[#E2E5E9] dark:border-slate-700 transition flex items-center gap-1 cursor-pointer shadow-sm"
                  >
                    <span>View Report</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>

                  <button
                    onClick={() => onDeleteItem(item.id)}
                    className="p-1.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 hover:bg-red-50 text-[#64748B] hover:text-[#B91C1C] border border-[#E2E5E9] dark:border-slate-800 transition cursor-pointer"
                    title="Delete record"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

