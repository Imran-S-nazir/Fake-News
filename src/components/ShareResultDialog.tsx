import React, { useEffect, useMemo, useState } from 'react';
import { X, Share2, Download, Copy, Check, Image as ImageIcon, MessageCircle, Loader2 } from 'lucide-react';
import { buildShareTextFromModel, type ShareCardModel } from '../utils/shareCard';
import { renderShareCardModel, shareCardFileName } from '../utils/renderShareCard';

interface Props {
  /** What goes on the card (buildShareCardModel / buildForensicsShareModel); memoize it in the caller. */
  model: ShareCardModel;
  /** Used in the downloaded file name. */
  id?: string;
  onClose: () => void;
}

type Done = 'text' | 'image' | 'download' | 'shared' | null;

/** Preview of the shareable card with ways to send it: system share sheet, copy image/text, download, WhatsApp. */
export const ShareResultDialog: React.FC<Props> = ({ model, id, onClose }) => {
  const text = useMemo(() => buildShareTextFromModel(model), [model]);
  const fileName = shareCardFileName(model.headline, id);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done>(null);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    renderShareCardModel(model)
      .then((b) => {
        if (cancelled) return;
        url = URL.createObjectURL(b);
        setBlob(b);
        setPreviewUrl(url);
      })
      .catch((e) => !cancelled && setError(e?.message || 'Could not create the card image.'));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [model]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const flash = (d: Done) => {
    setDone(d);
    setTimeout(() => setDone((cur) => (cur === d ? null : cur)), 2000);
  };

  const file = useMemo(
    () => (blob ? new File([blob], fileName, { type: 'image/png' }) : null),
    [blob, fileName],
  );
  const canShareFile = !!file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  const canCopyImage = !!blob && typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

  const shareNative = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], text });
      flash('shared');
    } catch (e: any) {
      if (e?.name !== 'AbortError') setError('Sharing failed. Download the image or copy the text instead.');
    }
  };

  const copyImage = async () => {
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flash('image');
    } catch {
      setError('Your browser blocked copying the image. Use Download instead.');
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      flash('text');
    } catch {
      setError('Your browser blocked copying. Select the text below and copy it manually.');
    }
  };

  const download = () => {
    if (!previewUrl) return;
    const a = document.createElement('a');
    a.href = previewUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    flash('download');
  };

  const btn =
    'px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 border transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const secondary = `${btn} bg-white dark:bg-slate-800 border-[#E2E5E9] dark:border-slate-700 text-[#334155] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Share result"
    >
      <div
        className="bg-white dark:bg-[#1E293B] rounded-2xl shadow-xl w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col border border-[#E2E5E9] dark:border-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E5E9] dark:border-slate-800">
          <div>
            <h3 className="font-bold text-[#172033] dark:text-white flex items-center gap-2">
              <Share2 className="w-4 h-4 text-[#0F766E]" /> Share this result
            </h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
              Reply in the chat where the message is going around. Nothing is uploaded; the card is made in your browser.
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label="Close">
            <X className="w-5 h-5 text-[#64748B]" />
          </button>
        </div>

        <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 p-5 overflow-y-auto">
          <div className="rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 flex items-start justify-center p-3 min-h-[240px]">
            {previewUrl ? (
              <img src={previewUrl} alt={`Share card: ${model.headline}`} className="w-full h-auto rounded-lg shadow-sm" />
            ) : error && !blob ? (
              <p className="text-xs text-red-600 self-center">{error}</p>
            ) : (
              <Loader2 className="w-6 h-6 animate-spin text-[#64748B] self-center" />
            )}
          </div>

          <div className="flex flex-col gap-3 min-w-0">
            {canShareFile && (
              <button
                onClick={shareNative}
                className={`${btn} bg-[#0F766E] hover:bg-[#115E59] text-white border-[#0F766E] py-2.5 text-sm`}
              >
                {done === 'shared' ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                Share image…
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={download} disabled={!previewUrl} className={secondary}>
                {done === 'download' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Download className="w-3.5 h-3.5" />}
                Download image
              </button>
              {canCopyImage && (
                <button onClick={copyImage} className={secondary}>
                  {done === 'image' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <ImageIcon className="w-3.5 h-3.5" />}
                  {done === 'image' ? 'Image copied' : 'Copy image'}
                </button>
              )}
              <button onClick={copyText} className={secondary}>
                {done === 'text' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                {done === 'text' ? 'Text copied' : 'Copy text'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(text)}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`${btn} bg-[#25D366]/10 border-[#25D366]/40 text-[#128C7E] dark:text-[#25D366] hover:bg-[#25D366]/20`}
              >
                <MessageCircle className="w-3.5 h-3.5" /> Send text on WhatsApp
              </a>
            </div>
            {canCopyImage && (
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Tip: on WhatsApp Web, <strong>Copy image</strong> then paste it into the chat with Ctrl+V.
              </p>
            )}
            {error && blob && <p className="text-xs text-red-600">{error}</p>}

            <div className="mt-1">
              <div className="text-[11px] font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider mb-1.5">Message text</div>
              <textarea
                readOnly
                value={text}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full h-56 text-xs font-mono p-3 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[#334155] dark:text-slate-200 resize-none"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
