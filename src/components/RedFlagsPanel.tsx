import React, { useState } from 'react';
import { Flag, ChevronDown, ChevronUp } from 'lucide-react';
import { RedFlag } from '../types';

/**
 * Manipulation tactics found in the message (false urgency, pressure to forward, vague authority, ...).
 * Found by rules, not the AI, so they also appear when the AI check could not run.
 */
export const RedFlagsPanel: React.FC<{ flags: RedFlag[] }> = ({ flags }) => {
  const [open, setOpen] = useState<string | null>(flags[0]?.kind ?? null);
  if (!flags.length) return null;
  return (
    <section
      id="section-red-flags"
      className="p-4 rounded-xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40"
      aria-label="Warning signs in this message"
    >
      <h3 className="text-xs font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300 flex items-center gap-2 mb-1">
        <Flag className="w-4 h-4" />
        {flags.length === 1 ? '1 warning sign' : `${flags.length} warning signs`} in this message
      </h3>
      <p className="text-[11px] text-rose-900/80 dark:text-rose-200/80 mb-3">
        These are tactics rumours and scams use to get forwarded. A warning sign is not proof that the message is false,
        but it is a reason to check before sharing.
      </p>
      <ul className="space-y-1.5">
        {flags.map((f) => {
          const isOpen = open === f.kind;
          return (
            <li key={f.kind} className="rounded-lg bg-white/80 dark:bg-slate-900/60 border border-rose-100 dark:border-rose-900/30">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : f.kind)}
                aria-expanded={isOpen}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm font-semibold text-[#172033] dark:text-slate-100 cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span aria-hidden>🚩</span>
                  <span className="truncate">{f.label}</span>
                </span>
                {isOpen ? <ChevronUp className="w-4 h-4 shrink-0 text-rose-700" /> : <ChevronDown className="w-4 h-4 shrink-0 text-rose-700" />}
              </button>
              {isOpen && (
                <div className="px-3 pb-3 text-xs text-[#334155] dark:text-slate-300 space-y-2">
                  <p>{f.explanation}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {f.excerpts.map((x) => (
                      <mark key={x} className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/40 text-rose-900 dark:text-rose-100 font-medium">
                        “{x}”
                      </mark>
                    ))}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
