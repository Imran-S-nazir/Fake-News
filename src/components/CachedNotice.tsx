import React from 'react';
import { History, RefreshCw } from 'lucide-react';

export function timeAgo(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(sec)) return 'earlier';
  if (sec < 60) return 'moments ago';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} days ago`;
}

/** Tells the user a result was reused from an identical earlier check, and offers a fresh check. */
export const CachedNotice: React.FC<{ cachedFrom: string; onRecheck?: () => void; rechecking?: boolean }> = ({ cachedFrom, onRecheck, rechecking }) => (
  <div
    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/40 text-xs text-sky-900 dark:text-sky-200"
    role="note"
  >
    <span className="flex items-center gap-2">
      <History className="w-4 h-4 shrink-0" />
      <span>
        <strong>Reused result</strong> from a check of the same content made {timeAgo(cachedFrom)} (
        {new Date(cachedFrom).toLocaleString()}). No new AI or paid checks were run.
      </span>
    </span>
    {onRecheck && (
      <button
        type="button"
        onClick={onRecheck}
        disabled={rechecking}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 font-bold hover:bg-sky-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${rechecking ? 'animate-spin' : ''}`} />
        Re-check now
      </button>
    )}
  </div>
);
