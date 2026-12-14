import React, { useEffect, useRef, useState } from 'react';
import { Volume2, Square } from 'lucide-react';
import { VerificationResult } from '../types';
import { buildSpeechText } from '../utils/speechText';

const LANG_NAMES: Record<string, string> = {
  'hi-IN': 'Hindi',
  'bn-IN': 'Bengali',
  'ta-IN': 'Tamil',
  'te-IN': 'Telugu',
  'mr-IN': 'Marathi',
  'en-IN': 'English',
};

const synth = (): SpeechSynthesis | null => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);

/** Best installed voice: exact tag (hi-IN), then the same language (hi-*); English also accepts any English voice. */
function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  const norm = (v: string) => v.toLowerCase().replace('_', '-');
  const want = norm(lang);
  const base = want.split('-')[0];
  return (
    voices.find((v) => norm(v.lang) === want) ||
    voices.find((v) => norm(v.lang).split('-')[0] === base) ||
    null
  );
}

/**
 * "Listen" reads the verdict aloud with the browser's built-in speech (free, offline-capable, nothing is uploaded),
 * for people who find reading long text hard. Click again to stop.
 */
export const ListenButton: React.FC<{ result: VerificationResult }> = ({ result }) => {
  const [speaking, setSpeaking] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const runId = useRef(0);

  useEffect(() => {
    const s = synth();
    if (!s) return;
    const load = () => setVoices(s.getVoices());
    load();
    s.addEventListener?.('voiceschanged', load);
    return () => {
      s.removeEventListener?.('voiceschanged', load);
      s.cancel(); // stop speaking when the result is closed
    };
  }, []);

  // A different result: stop reading the old one
  useEffect(() => {
    runId.current++;
    synth()?.cancel();
    setSpeaking(false);
    setTip(null);
  }, [result.id]);

  if (!synth()) return null;

  const stop = () => {
    runId.current++;
    synth()?.cancel();
    setSpeaking(false);
  };

  const start = () => {
    const s = synth()!;
    const { lang, parts } = buildSpeechText(result);
    const voice = pickVoice(voices.length ? voices : s.getVoices(), lang);
    setTip(
      voice || lang.startsWith('en')
        ? null
        : `No ${LANG_NAMES[lang] || lang} voice is installed on this device, so it may be read in another voice. You can add one in your phone or computer's text-to-speech settings.`,
    );
    s.cancel();
    const id = ++runId.current;
    setSpeaking(true);
    parts.forEach((text, i) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = voice?.lang || lang;
      if (voice) u.voice = voice;
      u.rate = 0.95;
      const finish = () => {
        if (runId.current === id) setSpeaking(false);
      };
      if (i === parts.length - 1) u.onend = finish;
      u.onerror = (e) => {
        // "interrupted"/"canceled" come from our own Stop button
        if (runId.current === id && e.error !== 'interrupted' && e.error !== 'canceled') {
          setTip('Your browser could not read this aloud. Try another browser, such as Chrome or Edge.');
        }
        finish();
      };
      s.speak(u);
    });
  };

  return (
    <span className="inline-flex flex-col items-start">
      <button
        type="button"
        onClick={speaking ? stop : start}
        aria-pressed={speaking}
        className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
        title={speaking ? 'Stop reading' : 'Read the verdict aloud'}
      >
        {speaking ? <Square className="w-3.5 h-3.5 text-[#B91C1C]" /> : <Volume2 className="w-3.5 h-3.5 text-[#0F766E]" />}
        <span>{speaking ? 'Stop' : 'Listen'}</span>
      </button>
      {tip && (
        <span role="status" className="mt-1 max-w-[16rem] text-[10px] leading-snug text-[#64748B] dark:text-slate-400">
          {tip}
        </span>
      )}
    </span>
  );
};
