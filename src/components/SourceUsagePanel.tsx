import React from 'react';
import { SourceIntelligenceEntry } from '../types';

export function formatDate(iso: string | null | undefined): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

const VERDICT_SEGMENTS = [
  { key: 'verified', label: 'Verified', color: '#15803D' },
  { key: 'false', label: 'False', color: '#B91C1C' },
  { key: 'misleading', label: 'Misleading', color: '#B45309' },
  { key: 'unverified', label: 'Unverified / Other', color: '#64748B' },
] as const;

/** Real usage of one source, from saved verifications. Also used inside the source detail modal. */
export const SourceUsagePanel: React.FC<{ source: Pick<SourceIntelligenceEntry, 'publisher' | 'domain' | 'usage'>; compact?: boolean }> = ({
  source,
  compact = false,
}) => {
  const u = source.usage;
  const totalVerdicts = VERDICT_SEGMENTS.reduce((n, seg) => n + u.claimVerdicts[seg.key], 0);

  return (
    <>
      {!compact && (
        <div className="flex items-start justify-between gap-3 border-b border-[#E2E5E9] dark:border-slate-800 pb-2.5">
          <div className="min-w-0">
            <span className="text-xs font-bold text-[#172033] dark:text-slate-200 font-serif break-words">{source.publisher}</span>
            <span className="text-[10px] text-[#64748B] block font-mono break-all">{source.domain}</span>
          </div>
          <span className="text-[11px] text-[#64748B] shrink-0">TruthCheck usage</span>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Verifications citing it', value: u.citedIn, color: 'text-[#0F766E]' },
          { label: 'Supporting evidence', value: u.supportingEvidence, color: 'text-[#15803D]' },
          { label: 'Contradicting evidence', value: u.contradictingEvidence, color: 'text-[#B91C1C]' },
        ].map((t) => (
          <div key={t.label} className="p-2.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800">
            <span className={`text-xl font-black font-serif block ${t.color}`}>{t.value}</span>
            <span className="text-[10px] text-[#64748B] leading-tight block">{t.label}</span>
          </div>
        ))}
      </div>

      {u.citedIn === 0 ? (
        <p className="text-xs text-[#64748B] py-6 text-center">Not cited in any verification yet.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap justify-between gap-x-3 text-[11px] text-[#64748B]">
            <span className="font-semibold text-[#172033] dark:text-slate-200">Verdicts of claims it was used for</span>
            <span>Last cited {formatDate(u.lastCitedAt) ?? 'unknown'}</span>
          </div>
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            {VERDICT_SEGMENTS.map((seg) =>
              u.claimVerdicts[seg.key] > 0 ? (
                <div key={seg.key} style={{ width: `${(u.claimVerdicts[seg.key] / totalVerdicts) * 100}%`, backgroundColor: seg.color }} />
              ) : null
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#334155] dark:text-slate-300">
            {VERDICT_SEGMENTS.map((seg) => (
              <span key={seg.key} className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: seg.color }} />
                {seg.label}: <strong>{u.claimVerdicts[seg.key]}</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[11px] text-[#334155] dark:text-slate-300 space-y-1">
        <span className="font-bold text-[#172033] dark:text-slate-200 block">How to read this:</span>
        <p className="leading-snug">
          Counted from real TruthCheck verifications (demo records excluded). The verdicts describe the claims this source was used to
          check, not the source's own accuracy: a source cited against a false claim usually helped debunk it.
        </p>
      </div>
    </>
  );
};
