import React, { useState } from 'react';
import { ScanText, ChevronDown, ChevronUp } from 'lucide-react';
import { ImageTextReading, ImageTextKind } from '../types';

const KIND_LABELS: Record<ImageTextKind, string> = {
  news_screenshot: 'News screenshot / graphic',
  social_post_screenshot: 'Social media post screenshot',
  chat_screenshot: 'Chat / WhatsApp forward',
  document_or_notice: 'Official-looking notice or document',
  quote_card: 'Quote card',
  meme: 'Meme',
  text_graphic: 'Text graphic',
  photo_with_caption: 'Photo with caption',
  photo_no_text: 'Photo',
  other: 'Image',
};

export const TEXT_IMAGE_KINDS: ImageTextKind[] = ['news_screenshot', 'social_post_screenshot', 'chat_screenshot', 'document_or_notice', 'quote_card', 'meme', 'text_graphic'];

export const isTextImageReading = (t?: ImageTextReading) => !!t && t.hasText && TEXT_IMAGE_KINDS.includes(t.kind);

/** "Text found in the image": what kind of image it is, who it claims to be from, and the claim that was checked. */
export const ImageTextPanel: React.FC<{ reading: ImageTextReading }> = ({ reading }) => {
  const [showText, setShowText] = useState(false);
  if (!reading.hasText) return null;
  return (
    <section id="section-image-text" className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/60 border border-[#E2E5E9] dark:border-slate-800 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
          <ScanText className="w-3.5 h-3.5 text-[#0F766E]" />
          Text found in the image
        </span>
        <span className="px-2.5 py-0.5 rounded bg-white dark:bg-slate-800 text-[#0F766E] dark:text-teal-300 border border-[#E2E5E9] dark:border-slate-700 text-[11px] font-semibold">
          {KIND_LABELS[reading.kind]}
        </span>
      </div>

      {(reading.attributedSource || reading.dateShown) && (
        <p className="text-[11px] text-[#334155] dark:text-slate-300">
          {reading.attributedSource && (
            <>
              Presented as coming from: <strong>{reading.attributedSource}</strong>
            </>
          )}
          {reading.attributedSource && reading.dateShown && ' · '}
          {reading.dateShown && <>Date shown: {reading.dateShown}</>}
        </p>
      )}

      {reading.checkable && reading.mainClaim ? (
        <div className="text-xs text-[#172033] dark:text-slate-100">
          <span className="text-[11px] font-bold text-[#64748B] dark:text-slate-400">Claim checked: </span>“{reading.mainClaim}”
          {reading.otherClaims.length > 0 && (
            <ul className="mt-1 list-disc list-inside text-[11px] text-[#475569] dark:text-slate-400">
              {reading.otherClaims.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-[#475569] dark:text-slate-400">No factual claim was found in the text, so there was nothing to fact-check in it.</p>
      )}

      <button
        type="button"
        onClick={() => setShowText((v) => !v)}
        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F766E] hover:underline cursor-pointer"
        aria-expanded={showText}
      >
        {showText ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        {showText ? 'Hide' : 'Show'} the text read from the image
      </button>
      {showText && (
        <blockquote lang={reading.language} className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700 text-xs text-[#334155] dark:text-slate-200 whitespace-pre-wrap">
          {reading.text}
        </blockquote>
      )}
      <p className="text-[10px] text-[#94A3B8]">Read automatically by an AI model; small reading errors are possible, especially in low-quality images.</p>
    </section>
  );
};
