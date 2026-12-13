import React from 'react';
import { Brain, RefreshCw, ExternalLink } from 'lucide-react';
import { RumourMatch } from '../types';
import { timeAgo } from './CachedNotice';

/**
 * Rumour memory. reused: this result is a remembered check of a near-identical message (with a fresh-check button).
 * Otherwise: a "seen before" note that shows the earlier rumour's claim, so the reader can judge if it is the same story.
 */
export const RumourMemoryNotice: React.FC<{ match: RumourMatch; onRecheck?: () => void }> = ({ match, onRecheck }) => {
  const pct = Math.round(match.similarity * 100);
  const when = `${timeAgo(match.checkedAt)} (${new Date(match.checkedAt).toLocaleDateString()})`;
  return (
    <div
      className="flex flex-wrap items-start justify-between gap-2 px-4 py-2.5 rounded-xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/40 text-xs text-violet-900 dark:text-violet-200"
      role="note"
    >
      <span className="flex items-start gap-2 min-w-0">
        <Brain className="w-4 h-4 shrink-0 mt-0.5" />
        {match.reused ? (
          <span>
            <strong>Answered from rumour memory.</strong> This message is {pct}% similar to a rumour TruthCheck checked {when}, so
            that result is shown instantly. No new AI check was run.
            {match.timesSeen > 1 && <> This rumour has now been seen {match.timesSeen} times.</>}
          </span>
        ) : (
          <span>
            <strong>Seen before:</strong> a similar rumour ({pct}% similar) was rated <strong>{match.verdict}</strong> {when}
            {match.source && (
              <>
                {' '}by{' '}
                <a href={match.source.url} target="_blank" rel="noopener noreferrer" className="underline inline-flex items-center gap-0.5">
                  {match.source.name}
                  <ExternalLink className="w-3 h-3" />
                </a>
              </>
            )}
            : <em>“{match.claim}”</em>. Compare it with this message: it may be a reworded copy, or a different claim.
          </span>
        )}
      </span>
      {match.reused && onRecheck && (
        <button
          type="button"
          onClick={onRecheck}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-violet-300 dark:border-violet-700 font-bold hover:bg-violet-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Check this exact message
        </button>
      )}
    </div>
  );
};
