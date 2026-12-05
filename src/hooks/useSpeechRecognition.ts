import { useEffect, useRef, useState } from 'react';

const SPEECH_LANG: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  hinglish: 'en-IN',
  bn: 'bn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  mr: 'mr-IN',
};

/**
 * Wraps the browser Web Speech API (Chrome, Edge, Safari).
 * `onFinal` receives the full transcript when the user stops speaking.
 */
export function useSpeechRecognition(language: string, onFinal: (text: string) => void) {
  const [isListening, setIsListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const transcriptRef = useRef('');
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  const SpeechRecognitionCtor =
    typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : undefined;
  const isSupported = !!SpeechRecognitionCtor;

  useEffect(() => () => recognitionRef.current?.abort(), []);

  const start = () => {
    if (!SpeechRecognitionCtor) {
      setError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    setError(null);
    setInterim('');
    transcriptRef.current = '';

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = SPEECH_LANG[language] || language || 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event: any) => {
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += piece;
        else interimText += piece;
      }
      transcriptRef.current = finalText;
      setInterim((finalText + ' ' + interimText).trim());
    };
    recognition.onerror = (event: any) => {
      setError(
        event.error === 'not-allowed'
          ? 'Microphone access was denied. Allow microphone permission and try again.'
          : event.error === 'no-speech'
          ? 'No speech detected. Please try again.'
          : `Voice input error: ${event.error}`
      );
    };
    recognition.onend = () => {
      setIsListening(false);
      const text = (transcriptRef.current || '').trim();
      if (text) onFinalRef.current(text);
    };

    recognitionRef.current = recognition;
    recognition.start();
    setIsListening(true);
  };

  const stop = () => {
    recognitionRef.current?.stop();
  };

  return { isSupported, isListening, interim, error, start, stop };
}
