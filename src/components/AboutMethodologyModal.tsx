import React from 'react';
import {
  X,
  ShieldCheck,
  Database,
  Scale,
  Lock,
  Award,
  AlertTriangle,
  FileCheck2,
  BookOpen,
} from 'lucide-react';

interface AboutMethodologyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AboutMethodologyModal: React.FC<AboutMethodologyModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-white dark:bg-[#1E293B] rounded-3xl p-6 sm:p-8 border border-[#E2E5E9] dark:border-slate-700 shadow-xl space-y-6 font-sans">
        {/* Modal Close Button */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-2 rounded-xl bg-[#F8F7F3] dark:bg-slate-800 text-[#64748B] hover:text-[#172033] dark:hover:text-white transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="space-y-1.5 border-b border-[#E2E5E9] dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#0F766E]/10 text-[#0F766E] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="text-xl font-bold text-[#172033] dark:text-white font-serif">TruthCheck Methodology & Standards</h3>
          </div>
          <p className="text-xs text-[#64748B] dark:text-slate-400">
            Transparent, evidence-based standards governing independent information verification.
          </p>
        </div>

        {/* Core Principles */}
        <div className="space-y-4 text-xs sm:text-sm text-[#334155] dark:text-slate-300">
          {/* Principle 1 */}
          <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5">
            <h4 className="font-bold text-[#172033] dark:text-white flex items-center gap-2 text-xs uppercase tracking-wider font-serif">
              <Scale className="w-4 h-4 text-[#0F766E]" />
              1. How Verdicts Are Made
            </h4>
            <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed font-sans">
              Verdicts are produced by an AI model (Google Gemini) from the evidence retrieved for each check. There is no human editorial review, so treat a result as a starting point for your own checking, not a final ruling.
            </p>
          </div>

          {/* Principle 2 */}
          <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5">
            <h4 className="font-bold text-[#172033] dark:text-white flex items-center gap-2 text-xs uppercase tracking-wider font-serif">
              <Database className="w-4 h-4 text-[#0F766E]" />
              2. Evidence Cross-Referencing & Primary Sources
            </h4>
            <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed font-sans">
              Each claim is searched in Google Fact Check Tools (published fact-checks) and, when configured, a live web search provider (Tavily or Brave). Evidence is shown only when it links to a page retrieved during that check; any other citation the AI suggests is removed.
            </p>
          </div>

          {/* Principle 3 */}
          <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5">
            <h4 className="font-bold text-[#172033] dark:text-white flex items-center gap-2 text-xs uppercase tracking-wider font-serif">
              <AlertTriangle className="w-4 h-4 text-[#B45309]" />
              3. Transparent Confidence Levels & Limitations
            </h4>
            <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed font-sans">
              Confidence (HIGH, MEDIUM, LOW) is the AI's own estimate. It is set to LOW when no retrieved source supports the verdict, every result lists its limitations, and when the AI cannot be reached the result says plainly that nothing was checked.
            </p>
          </div>

          {/* Principle 4 */}
          <div className="p-4 rounded-2xl bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5">
            <h4 className="font-bold text-[#172033] dark:text-white flex items-center gap-2 text-xs uppercase tracking-wider font-serif">
              <Lock className="w-4 h-4 text-[#15803D]" />
              4. User Privacy & Data Protection
            </h4>
            <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed font-sans">
              Your account stores your name and email. Checks you run while signed in are saved on the TruthCheck server under your account; checks run while signed out are saved without an account and nobody can view them. To analyse a claim, its text or media is sent to Google Gemini and to the search providers above. You can delete single records or your whole history at any time, and download any single result as a JSON file.
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="pt-2 border-t border-[#E2E5E9] dark:border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs transition cursor-pointer"
          >
            Close & Continue
          </button>
        </div>
      </div>
    </div>
  );
};

