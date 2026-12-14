import React, { useState, useEffect } from 'react';
import {
  FileText,
  Link2,
  Image as ImageIcon,
  Video,
  Search,
  Mic,
  MicOff,
  RefreshCw,
  AlertCircle,
  Layers,
  Database,
  Building2,
  Upload,
  X,
  FileAudio,
} from 'lucide-react';
import { VerificationResult } from '../types';
import { verifyClaim, fileToDataUrl } from '../services/apiClient';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { SAMPLE_CLAIMS_LIBRARY, SUPPORTED_LANGUAGES } from '../data/knowledgeBase';
import { VerificationResultCard } from './VerificationResultCard';

interface UniversalVerifierProps {
  initialQuery?: string;
  onInspectMediaTab?: () => void;
  onSaveResult?: (res: VerificationResult) => void;
}

type InputTab = 'text' | 'url' | 'image' | 'video' | 'audio';

export const UniversalVerifier: React.FC<UniversalVerifierProps> = ({
  initialQuery,
  onInspectMediaTab,
  onSaveResult,
}) => {
  const [activeTab, setActiveTab] = useState<InputTab>('text');
  const [contentInput, setContentInput] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('en');
  const [claimContext, setClaimContext] = useState('');
  const [uploadedFile, setUploadedFile] = useState<{ name: string; dataUrl: string } | null>(null);
  const speech = useSpeechRecognition(selectedLanguage, (text) =>
    setContentInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))
  );

  // The server does not report progress, so the loading box shows a real elapsed timer and what the check
  // involves, without pretending to know which step is running.
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyingType, setVerifyingType] = useState<InputTab>('text');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isVerifying) return;
    const started = Date.now();
    setElapsedSec(0);
    const timer = setInterval(() => setElapsedSec(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [isVerifying]);

  const checkSteps: Record<InputTab, { label: string; icon: typeof FileText }[]> = {
    text: [
      { label: 'Identify the claim', icon: Layers },
      { label: 'Search published fact-checks and the web', icon: Database },
      { label: 'AI compares the claim with the evidence', icon: Building2 },
    ],
    url: [
      { label: 'Download and read the article', icon: FileText },
      { label: 'Search published fact-checks and the web', icon: Database },
      { label: 'AI compares the article with the evidence', icon: Building2 },
    ],
    image: [
      { label: 'Image checks: Content Credentials, metadata, AI classifier, manipulation, reverse search', icon: ImageIcon },
      { label: 'Pixel forensics (ELA, noise)', icon: Layers },
      { label: 'AI visual review of the image and any claim', icon: Building2 },
    ],
    video: [
      { label: 'Frame-by-frame noise comparison', icon: Video },
      { label: 'AI visual review of the video (files up to 15 MB)', icon: Building2 },
    ],
    audio: [
      { label: 'AI writes down what is said in the voice note', icon: FileAudio },
      { label: 'Search published fact-checks and the web for its claim', icon: Database },
      { label: 'AI compares the claim with the evidence', icon: Building2 },
    ],
  };

  useEffect(() => {
    if (initialQuery) {
      setContentInput(initialQuery);
    }
  }, [initialQuery]);

  const MAX_UPLOAD_MB = 15;
  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setErrorMessage(`File is too large. Maximum size is ${MAX_UPLOAD_MB} MB.`);
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setUploadedFile({ name: file.name, dataUrl });
      setContentInput('');
      setErrorMessage(null);
    } catch (err: any) {
      setErrorMessage(err.message);
    }
  };

  const switchTab = (tab: InputTab) => {
    setActiveTab(tab);
    setUploadedFile(null);
    setErrorMessage(null);
  };

  // The last request, so "Re-check now" repeats exactly that check even if the inputs were edited since
  const [lastRequest, setLastRequest] = useState<{ input: string; tab: InputTab; language: string; context?: string } | null>(null);

  const runCheck = async (req: { input: string; tab: InputTab; language: string; context?: string }, fresh: boolean) => {
    setErrorMessage(null);
    setVerifyingType(req.tab);
    setIsVerifying(true);
    setResult(null);
    setLastRequest(req);
    try {
      const verification = await verifyClaim(req.input, req.tab, req.language, req.context, { fresh });
      setResult(verification);
      setIsVerifying(false);
      if (onSaveResult) onSaveResult(verification);
    } catch (err: any) {
      setIsVerifying(false);
      setErrorMessage(err.message || 'Verification process encountered an issue.');
    }
  };

  const handleVerify = async () => {
    const isMediaTab = activeTab === 'image' || activeTab === 'video' || activeTab === 'audio';
    const mainInput = isMediaTab && uploadedFile ? uploadedFile.dataUrl : contentInput.trim();
    if (!mainInput) {
      setErrorMessage(
        activeTab === 'audio'
          ? 'Please upload a voice note or paste a direct link to an audio file.'
          : isMediaTab
          ? `Please paste a ${activeTab} URL or upload a file.`
          : 'Please enter text or a URL to verify.'
      );
      return;
    }
    if (activeTab === 'url' && !/^https?:\/\//i.test(mainInput)) {
      setErrorMessage('Please enter a full URL starting with http:// or https://');
      return;
    }

    await runCheck(
      { input: mainInput, tab: activeTab, language: selectedLanguage, context: isMediaTab && claimContext.trim() ? claimContext.trim() : undefined },
      false
    );
  };

  const handleSelectSample = (sample: typeof SAMPLE_CLAIMS_LIBRARY[0]) => {
    const tabType = sample.type === 'image' ? 'image' : sample.type === 'video' ? 'video' : sample.type === 'url' ? 'url' : 'text';
    switchTab(tabType);
    setContentInput(sample.input);
    if (sample.category.includes('Hinglish')) setSelectedLanguage('hinglish');
    else if (sample.category.includes('Hindi')) setSelectedLanguage('hi');
    else if (sample.category.includes('Tamil')) setSelectedLanguage('ta');
    else if (sample.category.includes('Bengali')) setSelectedLanguage('bn');
    else setSelectedLanguage('en');
  };

  return (
    <div id="universal-verifier-container" className="max-w-5xl mx-auto space-y-8 py-4">
      {/* Workbench Header */}
      <div className="text-center space-y-2">
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Information Verification Workbench
        </h2>
        <p className="text-sm text-[#64748B] dark:text-slate-400 max-w-xl mx-auto font-sans">
          Submit text, news URLs, photos, or videos to cross-reference claims against reliable records.
        </p>
      </div>

      {/* Main Workbench Card */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-6 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-5">
        {/* Verification Workbench Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E5E9] dark:border-slate-800 pb-4">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800">
            <button
              id="input-tab-text"
              onClick={() => switchTab('text')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'text'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-slate-200'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Text</span>
            </button>

            <button
              id="input-tab-url"
              onClick={() => switchTab('url')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'url'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-slate-200'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Article URL</span>
            </button>

            <button
              id="input-tab-image"
              onClick={() => switchTab('image')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'image'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-slate-200'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Image</span>
            </button>

            <button
              id="input-tab-video"
              onClick={() => switchTab('video')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'video'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-slate-200'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Video</span>
            </button>

            <button
              id="input-tab-audio"
              onClick={() => switchTab('audio')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeTab === 'audio'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#172033] dark:hover:text-slate-200'
              }`}
            >
              <FileAudio className="w-3.5 h-3.5" />
              <span>Voice note</span>
            </button>
          </div>

          {/* Language Selector */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#64748B] dark:text-slate-400 font-semibold">Language:</span>
            <select
              id="verifier-language-select"
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value)}
              className="bg-white dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 text-[#172033] dark:text-slate-200 text-xs rounded-lg px-3 py-1.5 focus:outline-none focus:border-[#0F766E] font-medium"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Input Text Area */}
        <div className="space-y-3">
          {activeTab === 'text' && (
            <div className="relative">
              <textarea
                id="verifier-text-input"
                value={contentInput}
                onChange={(e) => setContentInput(e.target.value)}
                placeholder="Paste a headline, claim, message, or article here..."
                rows={5}
                className="w-full bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl p-4 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] dark:placeholder-slate-500 focus:outline-none focus:border-[#0F766E] focus:ring-1 focus:ring-[#0F766E] transition resize-y font-sans"
              />
              <div className="absolute right-3 bottom-3 flex items-center gap-2">
                <button
                  type="button"
                  id="voice-input-btn"
                  onClick={speech.isListening ? speech.stop : speech.start}
                  disabled={!speech.isSupported}
                  className={`p-2 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    speech.isListening
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] dark:text-slate-300 border border-[#E2E5E9] dark:border-slate-700'
                  }`}
                  title={!speech.isSupported ? 'Voice input not supported in this browser' : speech.isListening ? 'Stop listening' : 'Speak your claim'}
                >
                  {speech.isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#0F766E]" />}
                  <span>{speech.isListening ? 'Listening... tap to stop' : 'Voice Input'}</span>
                </button>
              </div>
              {speech.isListening && speech.interim && (
                <p className="mt-2 text-xs italic text-[#64748B] dark:text-slate-400">"{speech.interim}"</p>
              )}
              {speech.error && <p className="mt-2 text-xs text-red-600 dark:text-rose-400">{speech.error}</p>}
            </div>
          )}

          {activeTab === 'url' && (
            <div className="space-y-2">
              <input
                id="verifier-url-input"
                type="url"
                value={contentInput}
                onChange={(e) => setContentInput(e.target.value)}
                placeholder="Paste a news article URL (e.g. https://example.com/article)..."
                className="w-full bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E] transition font-sans"
              />
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                TruthCheck fetches the article, extracts its claims, and checks them and the publisher against available evidence.
              </p>
            </div>
          )}

          {activeTab === 'image' && (
            <div className="space-y-3">
              {uploadedFile ? (
                <div className="flex items-center gap-3 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#0F766E]/40 rounded-xl px-3 py-2">
                  <img src={uploadedFile.dataUrl} alt="" className="w-12 h-12 object-cover rounded-lg" />
                  <span className="flex-1 text-sm text-[#172033] dark:text-slate-100 truncate">{uploadedFile.name}</span>
                  <button
                    type="button"
                    onClick={() => setUploadedFile(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-[#64748B] cursor-pointer"
                    title="Remove file"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="verifier-image-input"
                    type="text"
                    value={contentInput}
                    onChange={(e) => setContentInput(e.target.value)}
                    placeholder="Paste a direct image URL..."
                    className="flex-1 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
                  />
                  <label className="px-4 py-2.5 rounded-xl border border-dashed border-[#0F766E]/60 text-[#0F766E] dark:text-teal-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer hover:bg-[#0F766E]/5 transition">
                    <Upload className="w-4 h-4" />
                    <span>Upload image</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={handleFileSelected} />
                  </label>
                </div>
              )}
              <input
                id="verifier-image-context"
                type="text"
                value={claimContext}
                onChange={(e) => setClaimContext(e.target.value)}
                placeholder="What claim is being made about this image? (optional)"
                className="w-full bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
              />
            </div>
          )}

          {activeTab === 'video' && (
            <div className="space-y-3">
              {uploadedFile ? (
                <div className="flex items-center gap-3 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#0F766E]/40 rounded-xl px-3 py-2">
                  <Video className="w-6 h-6 text-[#0F766E]" />
                  <span className="flex-1 text-sm text-[#172033] dark:text-slate-100 truncate">{uploadedFile.name}</span>
                  <button
                    type="button"
                    onClick={() => setUploadedFile(null)}
                    className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-[#64748B] cursor-pointer"
                    title="Remove file"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="verifier-video-input"
                    type="text"
                    value={contentInput}
                    onChange={(e) => setContentInput(e.target.value)}
                    placeholder="Paste a direct video URL..."
                    className="flex-1 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
                  />
                  <label className="px-4 py-2.5 rounded-xl border border-dashed border-[#0F766E]/60 text-[#0F766E] dark:text-teal-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer hover:bg-[#0F766E]/5 transition">
                    <Upload className="w-4 h-4" />
                    <span>Upload video</span>
                    <input type="file" accept="video/mp4,video/webm,video/quicktime" className="hidden" onChange={handleFileSelected} />
                  </label>
                </div>
              )}
              <input
                id="verifier-video-context"
                type="text"
                value={claimContext}
                onChange={(e) => setClaimContext(e.target.value)}
                placeholder="What claim is being made about this video? (optional)"
                className="w-full bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
              />
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="space-y-3">
              {uploadedFile ? (
                <div className="space-y-2 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#0F766E]/40 rounded-xl px-3 py-2">
                  <div className="flex items-center gap-3">
                    <FileAudio className="w-6 h-6 text-[#0F766E]" />
                    <span className="flex-1 text-sm text-[#172033] dark:text-slate-100 truncate">{uploadedFile.name}</span>
                    <button
                      type="button"
                      onClick={() => setUploadedFile(null)}
                      className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-[#64748B] cursor-pointer"
                      title="Remove file"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <audio controls src={uploadedFile.dataUrl} className="w-full h-9" />
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="verifier-audio-input"
                    type="text"
                    value={contentInput}
                    onChange={(e) => setContentInput(e.target.value)}
                    placeholder="Paste a direct link to an audio file..."
                    className="flex-1 bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
                  />
                  <label className="px-4 py-2.5 rounded-xl border border-dashed border-[#0F766E]/60 text-[#0F766E] dark:text-teal-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer hover:bg-[#0F766E]/5 transition">
                    <Upload className="w-4 h-4" />
                    <span>Upload voice note</span>
                    <input
                      type="file"
                      accept="audio/*,.ogg,.opus,.mp3,.m4a,.wav,.aac,.flac"
                      className="hidden"
                      onChange={handleFileSelected}
                    />
                  </label>
                </div>
              )}
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                WhatsApp voice notes (.opus / .ogg), MP3, M4A, WAV, AAC or FLAC, up to 15 MB. TruthCheck writes down what is said and
                fact-checks the claim. It does not judge whether the voice itself is real or AI-cloned.
              </p>
              <input
                id="verifier-audio-context"
                type="text"
                value={claimContext}
                onChange={(e) => setClaimContext(e.target.value)}
                placeholder="Where did you get it, or what is it said to be? (optional)"
                className="w-full bg-[#F8F7F3] dark:bg-slate-900/90 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-xs text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
              />
            </div>
          )}
        </div>

        {/* Error Callout */}
        {errorMessage && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-rose-950/40 border border-red-200 dark:border-rose-800 text-red-800 dark:text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Benchmark Test Cases Selector */}
        <div className="pt-1">
          <span className="text-[11px] font-bold text-[#64748B] dark:text-slate-400 block mb-2 uppercase tracking-wider">
            Benchmark Test Cases:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_CLAIMS_LIBRARY.map((sample, idx) => (
              <button
                key={idx}
                id={`benchmark-sample-${idx}`}
                onClick={() => handleSelectSample(sample)}
                className="px-2.5 py-1 rounded-md bg-[#F8F7F3] dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#334155] dark:text-slate-300 border border-[#E2E5E9] dark:border-slate-800 text-[11px] font-medium transition cursor-pointer hover:border-[#0F766E]"
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center justify-between pt-3 border-t border-[#E2E5E9] dark:border-slate-800">
          <button
            id="verifier-clear-btn"
            onClick={() => {
              setContentInput('');
              setClaimContext('');
              setUploadedFile(null);
              setErrorMessage(null);
              setResult(null);
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[#64748B] hover:text-[#172033] hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            Clear Input
          </button>

          <button
            id="verifier-check-info-btn"
            onClick={handleVerify}
            disabled={isVerifying}
            className="px-6 py-3 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs sm:text-sm transition shadow-sm flex items-center gap-2 active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {isVerifying ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Evaluating Evidence...</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                <span>Check Information</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Loading box: real elapsed time, no invented progress */}
      {isVerifying && (
        <div
          className="bg-white dark:bg-[#1E293B] rounded-2xl p-6 border border-[#0F766E]/40 space-y-4 animate-fadeIn shadow-sm"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center justify-between text-xs font-bold text-[#0F766E] dark:text-teal-300">
            <span className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-[#0F766E]" />
              Checking… this usually takes 10–60 seconds
            </span>
            <span className="font-mono" aria-label={`${elapsedSec} seconds elapsed`}>
              {elapsedSec}s
            </span>
          </div>

          <div className="w-full bg-[#F8F7F3] dark:bg-slate-900 rounded-full h-2 overflow-hidden border border-[#E2E5E9] dark:border-slate-800">
            <div className="bg-[#0F766E] h-full w-2/5 rounded-full animate-indeterminate" />
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
              What this check does
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {checkSteps[verifyingType].map((step) => {
                const StepIcon = step.icon;
                return (
                  <li
                    key={step.label}
                    className="p-2.5 rounded-xl border bg-[#F8F7F3] dark:bg-slate-900 border-[#E2E5E9] dark:border-slate-800 text-[11px] text-[#334155] dark:text-slate-300 flex items-start gap-2"
                  >
                    <StepIcon className="w-4 h-4 shrink-0 text-[#0F766E]" />
                    <span className="leading-tight">{step.label}</span>
                  </li>
                );
              })}
            </ul>
            {elapsedSec >= 45 && (
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Still working. The AI service can be slow when busy; the check stops on its own and reports "Unverified" if it
                takes too long.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Verification Result Display */}
      {result && !isVerifying && (
        <div className="space-y-4 animate-fadeIn">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#64748B] dark:text-slate-400 uppercase tracking-wider">
              Verification Report
            </span>
            <button
              onClick={() => {
                setResult(null);
                setContentInput('');
              }}
              className="text-xs text-[#0F766E] hover:underline font-bold cursor-pointer"
            >
              + Check Another Claim
            </button>
          </div>

          <VerificationResultCard
            result={result}
            onInspectMedia={onInspectMediaTab}
            onRecheck={lastRequest ? () => runCheck(lastRequest, true) : undefined}
          />
        </div>
      )}
    </div>
  );
};


