import React from 'react';
import { AudioLines } from 'lucide-react';
import { VoiceTranscript } from '../types';

/** "What was said in the voice note": the transcript, who the speaker cites, and the claim that was checked. */
export const VoiceTranscriptPanel: React.FC<{ voice: VoiceTranscript }> = ({ voice }) => (
  <section id="section-voice-text" className="p-4 rounded-xl bg-[#F8F7F3] dark:bg-slate-900/60 border border-[#E2E5E9] dark:border-slate-800 space-y-2.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
        <AudioLines className="w-3.5 h-3.5 text-[#0F766E]" />
        What was said in the voice note
      </span>
      {(voice.language || voice.durationSeconds) && (
        <span className="px-2.5 py-0.5 rounded bg-white dark:bg-slate-800 text-[#0F766E] dark:text-teal-300 border border-[#E2E5E9] dark:border-slate-700 text-[11px] font-semibold">
          {[voice.language, voice.durationSeconds ? `${voice.durationSeconds} s` : ''].filter(Boolean).join(' · ')}
        </span>
      )}
    </div>

    {voice.hasSpeech ? (
      <blockquote lang={voice.language} className="p-3 rounded-lg bg-white dark:bg-slate-800 border border-[#E2E5E9] dark:border-slate-700 text-xs text-[#334155] dark:text-slate-200 whitespace-pre-wrap max-h-48 overflow-y-auto">
        {voice.transcript}
      </blockquote>
    ) : (
      <p className="text-[11px] text-[#475569] dark:text-slate-400">No clear speech was found in this audio.</p>
    )}

    {voice.attributedSource && (
      <p className="text-[11px] text-[#334155] dark:text-slate-300">
        The speaker cites: <strong>{voice.attributedSource}</strong>. Being named in a voice note is not evidence that this person or
        organisation said it.
      </p>
    )}

    {voice.checkable && voice.mainClaim ? (
      <div className="text-xs text-[#172033] dark:text-slate-100">
        <span className="text-[11px] font-bold text-[#64748B] dark:text-slate-400">Claim checked: </span>“{voice.mainClaim}”
        {voice.otherClaims.length > 0 && (
          <ul className="mt-1 list-disc list-inside text-[11px] text-[#475569] dark:text-slate-400">
            {voice.otherClaims.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
      </div>
    ) : (
      voice.hasSpeech && <p className="text-[11px] text-[#475569] dark:text-slate-400">No factual claim was found in what was said.</p>
    )}
    <p className="text-[10px] text-[#94A3B8]">
      Transcribed automatically by an AI model; unclear words may be misheard. Whether the voice is genuine or AI-cloned was not checked.
    </p>
  </section>
);
