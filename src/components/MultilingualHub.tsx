import React, { useState } from 'react';
import {
  Globe2,
  RefreshCw,
  Search,
  CheckCircle2,
  Building,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { SupportedLanguage, VerificationResult } from '../types';
import { SUPPORTED_LANGUAGES } from '../data/knowledgeBase';
import { verifyClaim } from '../services/apiClient';
import { VerificationResultCard } from './VerificationResultCard';

export const MultilingualHub: React.FC = () => {
  const [selectedLang, setSelectedLang] = useState<SupportedLanguage>(SUPPORTED_LANGUAGES[2]); // Default Hinglish
  const [queryText, setQueryText] = useState(selectedLang.sampleQuery);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSelectLanguage = (lang: SupportedLanguage) => {
    setSelectedLang(lang);
    setQueryText(lang.sampleQuery);
    setResult(null);
  };

  const handleVerifyRegional = async () => {
    if (!queryText.trim()) return;
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      const data = await verifyClaim(queryText, 'text', selectedLang.code);
      setResult(data);
    } catch (e: any) {
      setErrorMessage(e.message || 'Verification failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div id="multilingual-hub-page" className="max-w-5xl mx-auto space-y-8 py-4 font-sans">
      {/* Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F766E]/10 border border-[#0F766E]/20 text-[#0F766E] text-xs font-semibold">
          <Globe2 className="w-3.5 h-3.5" />
          <span>Regional & Dialect Verification</span>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Multilingual & Regional Verification
        </h2>
        <p className="text-sm text-[#334155] dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
          Examine news and claims in Indic languages and mixed scripts (Hinglish). Cross-lingual evidence search matches regional statements against official archives.
        </p>
      </div>

      {/* Language Selector Carousel */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-4">
        <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider block">
          Select Regional Language / Dialect:
        </span>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {SUPPORTED_LANGUAGES.map((lang) => {
            const isSelected = selectedLang.code === lang.code;
            return (
              <button
                key={lang.code}
                onClick={() => handleSelectLanguage(lang)}
                className={`p-3 rounded-xl border text-center transition flex flex-col items-center justify-center space-y-1 cursor-pointer ${
                  isSelected
                    ? 'bg-[#0F766E]/10 border-[#0F766E] text-[#0F766E] shadow-sm font-bold'
                    : 'bg-[#F8F7F3] dark:bg-slate-900 border-[#E2E5E9] dark:border-slate-800 text-[#64748B] hover:text-[#172033]'
                }`}
              >
                <span className="text-xs font-bold">{lang.name}</span>
                <span className="text-[11px] opacity-80">{lang.nativeName}</span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-white dark:bg-slate-800 text-[#64748B] border border-[#E2E5E9] mt-1 font-medium">
                  {lang.region}
                </span>
              </button>
            );
          })}
        </div>

        {/* Input Text Area */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#172033] dark:text-slate-200">
              Inquiry in {selectedLang.name} ({selectedLang.nativeName}):
            </span>
            <button
              onClick={() => setQueryText(selectedLang.sampleQuery)}
              className="text-[11px] text-[#0F766E] hover:underline font-bold"
            >
              Reset to Benchmark Query
            </button>
          </div>

          <textarea
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            rows={4}
            className="w-full bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl p-4 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E] font-sans"
            placeholder={`Enter news or claim in ${selectedLang.name}...`}
          />

          <div className="flex items-center justify-between pt-1">
            <div className="text-[11px] text-[#64748B] flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E]" />
              <span>Cross-lingual matching evaluates regional dialect claims against official primary records.</span>
            </div>

            <button
              onClick={handleVerifyRegional}
              disabled={isProcessing}
              className="px-6 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs sm:text-sm transition flex items-center gap-2 active:scale-95 disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{isProcessing ? 'Verifying Claim...' : 'Verify Regional Claim'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Multilingual Verification Result */}
      {errorMessage && (
        <p className="text-xs text-red-600 dark:text-rose-400 text-center">{errorMessage}</p>
      )}

      {result && !isProcessing && (
        <div className="space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider">
              Regional Verification Output ({selectedLang.name})
            </span>
          </div>
          <VerificationResultCard result={result} />
        </div>
      )}
    </div>
  );
};

