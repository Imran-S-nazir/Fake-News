import React from 'react';
import { ShieldCheck, Bot, FileSearch, ScanSearch, Globe, ExternalLink, AlertTriangle, CheckCircle2, HelpCircle, Layers } from 'lucide-react';
import { ImagePipelineReport, ImageSignalResult, ImageSignalFinding, ImageSignalId, ImageVerdict } from '../types';

const SIGNAL_ICONS: Record<ImageSignalId, React.ElementType> = {
  c2pa: ShieldCheck,
  ai_classifier: Bot,
  metadata: FileSearch,
  manipulation: ScanSearch,
  reverse_search: Globe,
};

const VERDICT_STYLES: Record<ImageVerdict, { box: string; icon: React.ElementType }> = {
  likely_real: { box: 'bg-emerald-50 dark:bg-emerald-950/40 text-[#15803D] border-emerald-200 dark:border-emerald-800', icon: CheckCircle2 },
  no_ai_detected: { box: 'bg-sky-50 dark:bg-sky-950/40 text-[#0369A1] dark:text-sky-300 border-sky-200 dark:border-sky-800', icon: HelpCircle },
  suspicious: { box: 'bg-amber-50 dark:bg-amber-950/40 text-[#B45309] border-amber-200 dark:border-amber-800', icon: AlertTriangle },
  likely_ai_generated: { box: 'bg-red-50 dark:bg-rose-950/40 text-[#B91C1C] border-red-200 dark:border-rose-800', icon: Bot },
  inconclusive: { box: 'bg-slate-50 dark:bg-slate-900 text-[#475569] dark:text-slate-300 border-slate-200 dark:border-slate-700', icon: HelpCircle },
};

const FINDING_BADGE: Record<ImageSignalFinding, { text: string; cls: string }> = {
  supports_real: { text: 'Supports real', cls: 'bg-[#15803D]/10 text-[#15803D] dark:text-emerald-300' },
  neutral: { text: 'No signal', cls: 'bg-slate-500/10 text-[#475569] dark:text-slate-300' },
  context: { text: 'Context', cls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  suspicious: { text: 'Suspicious', cls: 'bg-[#B45309]/10 text-[#B45309] dark:text-amber-300' },
  manipulated: { text: 'Manipulated', cls: 'bg-[#B91C1C]/10 text-[#B91C1C] dark:text-rose-300' },
  ai_generated: { text: 'AI-generated', cls: 'bg-[#B91C1C]/10 text-[#B91C1C] dark:text-rose-300' },
};

function statusBadge(s: ImageSignalResult): { text: string; cls: string } {
  if (s.status === 'ran') return FINDING_BADGE[s.finding];
  if (s.status === 'unavailable') return { text: 'Not configured', cls: 'bg-slate-500/10 text-[#64748B]' };
  if (s.status === 'skipped') return { text: 'Skipped', cls: 'bg-slate-500/10 text-[#64748B]' };
  return { text: 'Error', cls: 'bg-[#B91C1C]/10 text-[#B91C1C]' };
}

function SignalDetails({ s }: { s: ImageSignalResult }) {
  const d = s.details || {};
  // Video container metadata (has `container`); image metadata is handled below
  if (s.id === 'metadata' && d.container) {
    const rows = [
      ['Container', d.container],
      ['Camera', [d.cameraMake, d.cameraModel].filter(Boolean).join(' ')],
      ['Encoder / software', [d.software, d.encoder].filter(Boolean).join(' / ')],
      ['Created', d.creationTime],
    ].filter(([, v]) => v);
    const flags = (d.flags || []).filter((f: any) => f.severity !== 'info');
    return (
      <div className="text-[10px] text-[#64748B] space-y-0.5">
        {rows.map(([k, v]) => (
          <p key={k}>
            {k}: <span className="font-mono">{v}</span>
          </p>
        ))}
        {flags.map((f: any) => (
          <p key={f.code}>
            <span className="font-semibold uppercase">{f.severity}</span>: {f.message}
          </p>
        ))}
      </div>
    );
  }
  if (s.id === 'metadata' && Array.isArray(d.flags)) {
    const flags = d.flags.filter((f: any) => f.severity !== 'info');
    if (!flags.length) return null;
    return (
      <ul className="list-disc list-inside text-[10px] text-[#64748B] space-y-0.5">
        {flags.map((f: any) => (
          <li key={f.code}>
            <span className="font-semibold uppercase">{f.severity}</span>: {f.message}
          </li>
        ))}
      </ul>
    );
  }
  if (s.id === 'reverse_search') {
    const pages: Array<{ url: string; title?: string; exact: boolean }> = d.pages || [];
    const links: Array<{ name: string; url: string }> = d.manualLinks || [];
    return (
      <div className="space-y-1">
        {pages.slice(0, 5).map((p) => (
          <a key={p.url} href={p.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1 text-[10px] text-[#0F766E] hover:underline truncate">
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span className="truncate">{p.title || p.url}</span>
            {p.exact && <span className="shrink-0 text-[9px] font-bold text-[#64748B]">(exact copy)</span>}
          </a>
        ))}
        {d.bestGuess && <p className="text-[10px] text-[#64748B]">Best guess: {d.bestGuess}</p>}
        {links.length > 0 && (
          <p className="text-[10px] text-[#64748B] flex flex-wrap gap-x-2">
            <span>Search by hand:</span>
            {links.map((l) => (
              <a key={l.name} href={l.url} target="_blank" rel="noreferrer noopener" className="text-[#0F766E] hover:underline">
                {l.name}
              </a>
            ))}
          </p>
        )}
      </div>
    );
  }
  if (s.id === 'ai_classifier' && Array.isArray(d.frames) && d.frames.length) {
    return (
      <div className="flex flex-wrap gap-1">
        {d.frames.map((f: any) => (
          <span key={f.timestamp} className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700 text-[10px] font-mono text-[#334155] dark:text-slate-300">
            {f.timestamp}: {Math.round(f.ai * 100)}% AI{typeof f.deepfake === 'number' ? ` · ${Math.round(f.deepfake * 100)}% deepfake` : ''}
          </span>
        ))}
      </div>
    );
  }
  if (s.id === 'c2pa' && d.present) {
    return (
      <p className="text-[10px] text-[#64748B]">
        State: <span className="font-mono">{d.validationState || 'unvalidated'}</span>
        {d.claimGenerator ? ` · Created with: ${d.claimGenerator}` : ''}
      </p>
    );
  }
  return null;
}

export const ImageSignalsPanel: React.FC<{ pipeline: ImagePipelineReport; compact?: boolean }> = ({ pipeline, compact }) => {
  const style = VERDICT_STYLES[pipeline.verdict];
  const VerdictIcon = style.icon;
  const showConfidence = pipeline.verdict !== 'inconclusive';

  return (
    <div className="space-y-3">
      <div className={`p-3 rounded-xl border flex items-center gap-3 ${style.box}`}>
        <VerdictIcon className="w-6 h-6 shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-extrabold font-serif">{pipeline.verdictLabel}</p>
          {showConfidence ? (
            <div className="flex items-center gap-2 mt-1">
              <div className="flex-1 h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden" aria-hidden>
                <div className="h-full rounded-full bg-current" style={{ width: `${pipeline.confidence}%` }} />
              </div>
              <span className="text-[11px] font-mono font-bold">{pipeline.confidence}% confidence</span>
            </div>
          ) : (
            <p className="text-[11px] mt-0.5">Not enough evidence for a verdict.</p>
          )}
        </div>
      </div>

      {!compact && pipeline.reasons.length > 0 && (
        <ul className="text-[11px] text-[#334155] dark:text-slate-300 space-y-0.5 list-disc list-inside">
          {pipeline.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}

      <div className="space-y-1.5">
        {pipeline.signals.map((s) => {
          const Icon = SIGNAL_ICONS[s.id] || Layers;
          const badge = statusBadge(s);
          return (
            <div key={s.id} className="p-2.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-[#172033] dark:text-slate-200">
                  <Icon className="w-3.5 h-3.5 text-[#0F766E]" />
                  {s.label}
                </span>
                <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${badge.cls}`}>
                  {badge.text}
                  {typeof s.score === 'number' && s.status === 'ran' ? ` · ${Math.round(s.score * 100)}%` : ''}
                </span>
              </div>
              {!compact && (
                <>
                  <p className="text-[11px] text-[#334155] dark:text-slate-300 leading-snug">{s.summary}</p>
                  <SignalDetails s={s} />
                  {s.engine && (
                    <p className="text-[9px] text-[#94A3B8]">
                      {s.engine}
                      {s.durationMs !== undefined ? ` · ${(s.durationMs / 1000).toFixed(1)} s` : ''}
                    </p>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-[10px] text-[#64748B]">
        Signals are evidence, not proof. Confidence is capped at {pipeline.thresholds.maxConfidence}%: no automated check can be 100% sure.
      </p>
    </div>
  );
};
