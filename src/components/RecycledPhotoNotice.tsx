import React from 'react';
import { History, ExternalLink } from 'lucide-react';
import { PhotoMatch } from '../types';
import { timeAgo } from './CachedNotice';

const HOW: Record<PhotoMatch['how'], string> = {
  same: 'the same picture (possibly resized or recompressed)',
  cropped: 'a cropped or bordered copy of it',
  mirrored: 'a mirror-image copy of it',
};

/** Recycled photo: this picture matches one that an earlier check flagged. Shown next to the fresh result. */
export const RecycledPhotoNotice: React.FC<{ match: PhotoMatch }> = ({ match }) => {
  const when = `${timeAgo(match.checkedAt)} (${new Date(match.checkedAt).toLocaleDateString()})`;
  return (
    <div
      id="recycled-photo-notice"
      role="note"
      className="flex items-start gap-2 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-950 dark:text-amber-100"
    >
      <History className="w-4 h-4 shrink-0 mt-0.5" />
      <span>
        <strong>Recycled photo:</strong> this image is {HOW[match.how]} that TruthCheck checked {when}. It was rated{' '}
        <strong>{match.verdict}</strong>
        {match.assessment && <> (picture judged {match.assessment})</>}, for the claim “{match.claim}”
        {match.source && (
          <>
            {' '}
            (
            <a href={match.source.url} target="_blank" rel="noopener noreferrer" className="underline inline-flex items-center gap-0.5">
              {match.source.name}
              <ExternalLink className="w-3 h-3" />
            </a>
            )
          </>
        )}
        . Old photos are often reshared with a new caption, so check whether this message makes a different claim.
        {match.timesSeen > 1 && <> This photo has now been seen {match.timesSeen} times.</>}
      </span>
    </div>
  );
};
