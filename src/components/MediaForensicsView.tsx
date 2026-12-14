import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Tv,
  ImageIcon,
  Video,
  CheckCircle2,
  AlertOctagon,
  Upload,
  Eye,
  Camera,
  RefreshCw,
  Info,
  Calendar,
  Sliders,
  ExternalLink,
  Fingerprint,
  Cpu,
  Activity,
  ScanSearch,
  Share2,
} from 'lucide-react';
import { MediaForensicsReport } from '../types';
import { ImageSignalsPanel } from './ImageSignalsPanel';
import { analyzeMedia, fileToDataUrl } from '../services/apiClient';
import { CachedNotice } from './CachedNotice';
import { RecycledPhotoNotice } from './RecycledPhotoNotice';
import { ShareResultDialog } from './ShareResultDialog';
import { buildForensicsShareModel } from '../utils/shareCard';

export const MediaForensicsView: React.FC = () => {
  const [mediaUrl, setMediaUrl] = useState(
    'https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=1200&q=80'
  );
  const [mediaType, setMediaType] = useState<'image' | 'video'>('image');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [report, setReport] = useState<MediaForensicsReport | null>(null);
  const [lastAnalysis, setLastAnalysis] = useState<{ url: string; type: 'image' | 'video' } | null>(null);
  const [viewMode, setViewMode] = useState<'original' | 'ela' | 'noise' | 'trufor'>('original');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  // The card shows the analysed file (lastAnalysis), not whatever is in the URL box now
  const shareModel = useMemo(
    () => (sharing && report ? buildForensicsShareModel(report, lastAnalysis?.url) : null),
    [sharing, report, lastAnalysis],
  );

  const sampleMediaFiles = [
    {
      title: 'Sample Image A',
      type: 'image' as const,
      url: 'https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=1200&q=80',
      tag: 'Image Sample A',
    },
    {
      title: 'Sample Image B',
      type: 'image' as const,
      url: 'https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1200&q=80',
      tag: 'Image Sample B',
    },
    {
      title: 'Sample Video Clip',
      type: 'video' as const,
      url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
      tag: 'Video Sample',
    },
  ];

  const handleRunAnalysis = async (urlToUse?: string, typeToUse?: 'image' | 'video', fresh = false) => {
    const targetUrl = (urlToUse || mediaUrl).trim();
    const targetType = typeToUse || mediaType;
    if (!targetUrl) {
      setErrorMessage('Paste a media URL or upload a file first.');
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    setReport(null);
    setSharing(false);
    try {
      const data = await analyzeMedia(targetUrl, targetType, { fresh });
      setReport(data);
      setLastAnalysis({ url: targetUrl, type: targetType });
    } catch (e: any) {
      setErrorMessage(e.message || 'Forensic analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const analyzeFile = async (file: File) => {
    if (file.size > 25 * 1024 * 1024) {
      setErrorMessage('File is too large. Maximum size is 25 MB.');
      return;
    }
    const type = file.type.startsWith('video/') ? 'video' : 'image';
    try {
      const dataUrl = await fileToDataUrl(file);
      setMediaType(type);
      setMediaUrl(dataUrl);
      setUploadedName(file.name);
      handleRunAnalysis(dataUrl, type);
    } catch (err: any) {
      setErrorMessage(err.message);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) analyzeFile(file);
  };

  // Paste an image from the clipboard (Ctrl+V) anywhere on this page; pasted text still goes to the URL box
  const analyzeFileRef = useRef(analyzeFile);
  analyzeFileRef.current = analyzeFile;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items || []).find((i) => i.kind === 'file' && i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      analyzeFileRef.current(new File([file], file.name || `pasted-image.${file.type.split('/')[1] || 'png'}`, { type: file.type }));
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const noiseData = report?.noiseAnalysis;
  // Layers exist only when the pixel worker actually produced them; nothing is imitated with CSS filters
  const hasNoiseMap = !!noiseData?.heatmapDataUrl;
  const hasElaMap = !!report?.elaHeatmapDataUrl;
  const truforMap = report?.imagePipeline?.manipulationHeatmapDataUrl;
  const isSuspicious =
    report?.assessment === 'Potentially Manipulated' ||
    report?.assessment === 'Synthetic / Digital Render' ||
    report?.assessment === 'Synthetic / AI-Generated';

  return (
    <div id="media-forensics-page" className="max-w-6xl mx-auto space-y-8 py-4 font-sans">
      {shareModel && <ShareResultDialog model={shareModel} onClose={() => setSharing(false)} />}
      {/* Title & Introduction */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F766E]/10 border border-[#0F766E]/20 text-[#0F766E] text-xs font-semibold">
          <Tv className="w-3.5 h-3.5" />
          <span>Media Inspection Studio</span>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Media Inspection & Image Forensics
        </h2>
        <p className="text-sm text-[#334155] dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
          Images are checked with five independent signals: Content Credentials (C2PA), an AI-generated image classifier, metadata consistency, TruFor manipulation detection and reverse image search. They are combined into one verdict. Results are evidence, not proof.
        </p>
      </div>

      {/* Upload and Sample Bar */}
      <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-6 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setMediaType('image')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                mediaType === 'image'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'bg-[#F8F7F3] dark:bg-slate-900 text-[#64748B] hover:text-[#172033]'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Image Forensics</span>
            </button>
            <button
              onClick={() => setMediaType('video')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                mediaType === 'video'
                  ? 'bg-[#0F766E] text-white shadow-sm'
                  : 'bg-[#F8F7F3] dark:bg-slate-900 text-[#64748B] hover:text-[#172033]'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Video Frame Analysis</span>
            </button>
          </div>

          {/* Preset Sample Selector */}
          <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
            <span className="font-semibold">Load Sample:</span>
            {sampleMediaFiles.map((s, idx) => (
              <button
                key={idx}
                onClick={() => {
                  setMediaUrl(s.url);
                  setMediaType(s.type);
                  setUploadedName(null);
                  handleRunAnalysis(s.url, s.type);
                }}
                className="px-2.5 py-1 rounded bg-[#F8F7F3] dark:bg-slate-900 hover:bg-slate-100 text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-800 text-[11px] font-semibold transition cursor-pointer"
              >
                {s.tag}
              </button>
            ))}
          </div>
        </div>

        {/* Media URL Input */}
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={uploadedName ? `Uploaded file: ${uploadedName}` : mediaUrl}
            onChange={(e) => {
              setUploadedName(null);
              setMediaUrl(e.target.value);
            }}
            onFocus={() => {
              if (uploadedName) {
                setUploadedName(null);
                setMediaUrl('');
              }
            }}
            placeholder="Enter an image/video URL, upload a file, or paste an image (Ctrl+V)..."
            className="flex-1 bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
          />
          <button
            onClick={() => handleRunAnalysis()}
            disabled={isAnalyzing}
            className="px-6 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-xs sm:text-sm transition flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50 cursor-pointer shadow-sm"
          >
            {isAnalyzing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
            <span>{isAnalyzing ? 'Inspecting Pixels...' : 'Run Forensic Audit'}</span>
          </button>
          <label className="px-4 py-2.5 rounded-xl border border-dashed border-[#0F766E]/60 text-[#0F766E] dark:text-teal-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer hover:bg-[#0F766E]/5 transition">
            <Upload className="w-4 h-4" />
            <span>Upload File</span>
            <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" className="hidden" onChange={handleFileUpload} />
          </label>
        </div>
        {errorMessage && (
          <p className="text-xs text-red-600 dark:text-rose-400 flex items-center gap-1.5">
            <AlertOctagon className="w-3.5 h-3.5" />
            {errorMessage}
          </p>
        )}
      </div>

      {/* Main Inspection Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Visual Inspector */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-4 border border-[#E2E5E9] dark:border-slate-800 shadow-sm space-y-3">
            {/* View Filter Toggles */}
            <div className="flex flex-wrap items-center justify-between border-b border-[#E2E5E9] dark:border-slate-800 pb-2.5 text-xs gap-2">
              <span className="font-bold text-[#172033] dark:text-slate-300 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#0F766E]" />
                Forensic Filter Layer:
              </span>
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800">
                <button
                  onClick={() => setViewMode('original')}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer ${
                    viewMode === 'original' ? 'bg-[#0F766E] text-white' : 'text-[#64748B] hover:text-[#172033]'
                  }`}
                >
                  Raw Pixel View
                </button>
                <button
                  onClick={() => setViewMode('noise')}
                  disabled={!hasNoiseMap}
                  title={hasNoiseMap ? undefined : 'Available after analysis when pixel analysis ran'}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed ${
                    viewMode === 'noise' ? 'bg-[#0F766E] text-white' : 'text-[#64748B] hover:text-[#172033]'
                  }`}
                >
                  <Fingerprint className="w-3 h-3" />
                  Noise Residual
                </button>
                <button
                  onClick={() => setViewMode('ela')}
                  disabled={!hasElaMap}
                  title={hasElaMap ? undefined : 'Available after analysis when pixel analysis ran'}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    viewMode === 'ela' ? 'bg-[#0F766E] text-white' : 'text-[#64748B] hover:text-[#172033]'
                  }`}
                >
                  ELA Layer
                </button>
                <button
                  onClick={() => setViewMode('trufor')}
                  disabled={!truforMap}
                  title={truforMap ? undefined : 'Available when TruFor manipulation detection ran'}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed ${
                    viewMode === 'trufor' ? 'bg-[#0F766E] text-white' : 'text-[#64748B] hover:text-[#172033]'
                  }`}
                >
                  <ScanSearch className="w-3 h-3" />
                  TruFor Map
                </button>
              </div>
            </div>

            {/* Canvas Container */}
            <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-[#E2E5E9] dark:border-slate-800">
              {mediaType === 'image' ? (
                <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
                  <img
                    src={
                      viewMode === 'trufor' && truforMap
                        ? truforMap
                        : viewMode === 'noise' && hasNoiseMap
                        ? noiseData!.heatmapDataUrl
                        : viewMode === 'ela' && hasElaMap
                        ? report!.elaHeatmapDataUrl
                        : mediaUrl
                    }
                    alt="Forensic inspection subject"
                    referrerPolicy="no-referrer"
                    className="max-h-full object-contain transition-all duration-300"
                  />
                  {viewMode === 'noise' && hasNoiseMap && (
                    <div className="absolute inset-0 bg-cyan-950/40 mix-blend-color-dodge pointer-events-none flex flex-col justify-between p-3">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] bg-slate-950/90 text-cyan-300 font-mono px-2 py-1 rounded border border-cyan-500/40 flex items-center gap-1.5">
                          <Fingerprint className="w-3 h-3 text-cyan-400" />
                          Image noise residual (wavelet high-pass), computed on a scaled copy
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-950/90 text-slate-200 border border-slate-600/50">
                          {noiseData!.status}
                        </span>
                      </div>
                      <div className="text-[10px] bg-slate-950/80 text-slate-300 p-1.5 rounded backdrop-blur-sm border border-slate-700/50">
                        Noise variance: <strong className="text-cyan-300 font-mono">{noiseData!.noiseVariance}</strong>. Does not identify the camera.
                      </div>
                    </div>
                  )}
                  {viewMode === 'trufor' && truforMap && (
                    <div className="absolute inset-0 pointer-events-none flex items-end p-3">
                      <span className="text-[10px] bg-slate-950/90 text-amber-300 px-2 py-1 rounded border border-amber-500/40">
                        TruFor localization: red/yellow areas are more likely to have been manipulated
                      </span>
                    </div>
                  )}
                  {viewMode === 'ela' && hasElaMap && (
                    <div className="absolute inset-0 pointer-events-none flex items-end p-3">
                      <span className="text-[10px] bg-slate-950/90 text-teal-300 px-2 py-1 rounded border border-teal-500/40">
                        ELA heatmap: brighter areas re-compress differently from the rest (computed on a scaled copy)
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <video
                  src={mediaUrl}
                  controls
                  className="max-h-full max-w-full rounded-lg"
                />
              )}
            </div>

            {/* Video Frame Anomaly Timeline if video */}
            {report?.frameAnalysis && (
              <div className="pt-3 border-t border-[#E2E5E9] dark:border-slate-800 space-y-2">
                <span className="text-xs font-bold text-[#172033] dark:text-slate-300 block">
                  Temporal Frame Anomalies:
                </span>
                <div className="grid grid-cols-4 gap-2 text-xs">
                  {report.frameAnalysis.map((frame, idx) => (
                    <div
                      key={idx}
                      className={`p-2 rounded-lg border text-center ${
                        frame.anomalyScore > 50
                          ? 'bg-red-50 dark:bg-rose-950/30 border-red-200 text-[#B91C1C]'
                          : 'bg-[#F8F7F3] dark:bg-slate-900 border-[#E2E5E9] text-[#334155]'
                      }`}
                    >
                      <span className="text-[10px] font-mono block text-[#64748B]">{frame.timestamp}</span>
                      <span className="font-bold font-mono text-xs">Score: {frame.anomalyScore}%</span>
                      <p className="text-[10px] text-[#64748B] mt-1 line-clamp-1">{frame.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Detailed Diagnostic Report */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white dark:bg-[#1E293B] rounded-2xl p-5 border border-[#E2E5E9] dark:border-slate-800 space-y-4 shadow-sm">
            {/* Assessment Verdict Header */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider block">
                  Forensic Assessment
                </span>
                {report && !isAnalyzing && (
                  <button
                    onClick={() => setSharing(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                    title="Make a shareable card for WhatsApp and other chats"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2.5 rounded-xl border ${
                    isSuspicious
                      ? 'bg-red-50 dark:bg-rose-950/40 text-[#B91C1C] border-red-200'
                      : report?.assessment === 'Likely Authentic'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#15803D] border-emerald-200'
                      : 'bg-slate-50 dark:bg-slate-900 text-[#64748B] border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isSuspicious ? (
                    <AlertOctagon className="w-6 h-6" />
                  ) : (
                    <CheckCircle2 className="w-6 h-6" />
                  )}
                </div>
                <div>
                  <h3 className="text-xl font-extrabold text-[#172033] dark:text-white font-serif">
                    {isAnalyzing ? 'Analyzing...' : report?.assessment || 'Awaiting Inspection'}
                  </h3>
                  <div className="flex items-center gap-2 text-xs text-[#64748B] mt-0.5">
                    <span>Confidence Level:</span>
                    <span className="font-bold text-[#172033] dark:text-slate-200">{report?.confidence || '—'}</span>
                  </div>
                </div>
              </div>
            </div>

            {report?.cachedFrom && lastAnalysis && (
              <CachedNotice
                cachedFrom={report.cachedFrom}
                rechecking={isAnalyzing}
                onRecheck={() => handleRunAnalysis(lastAnalysis.url, lastAnalysis.type, true)}
              />
            )}

            {report?.photoMatch && <RecycledPhotoNotice match={report.photoMatch} />}

            {/* Combined five-signal image verdict */}
            {report?.imagePipeline && (
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider block">Authenticity Signals</span>
                <ImageSignalsPanel pipeline={report.imagePipeline} />
              </div>
            )}

            {/* Image Noise Analysis Card (single-image noise level, not camera identification) */}
            {noiseData && (
            <div className="p-4 rounded-xl bg-gradient-to-br from-cyan-950/30 via-slate-900 to-slate-900 border border-cyan-500/20 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                    <Fingerprint className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-bold text-xs text-white">Image Noise Analysis</h4>
                    <p className="text-[10px] text-slate-400">Noise strength of this one image. Not camera identification (PRNU).</p>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-full border ${
                    noiseData.noiseBand === 'typical'
                      ? 'bg-slate-500/10 text-slate-200 border-slate-500/30'
                      : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {noiseData.status}
                </span>
              </div>

              {/* Noise measurement (no invented authenticity score) */}
              <div className="text-[11px] bg-slate-950/70 p-2.5 rounded-lg border border-slate-800 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Noise variance</span>
                  <span className="font-mono text-cyan-300 font-bold">{noiseData.noiseVariance}</span>
                </div>
                {noiseData.residualPattern && <p className="text-slate-300 text-[10px] leading-snug">{noiseData.residualPattern}</p>}
              </div>
            </div>
            )}

            {/* Score Indicators Matrix */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1">
                <span className="text-[10px] text-[#64748B] uppercase font-bold">ELA Unevenness</span>
                <div className="flex items-center justify-between">
                  <span className="text-base font-extrabold font-mono text-[#0F766E]">
                    {report?.elaScore !== undefined ? `${report.elaScore}/100` : '—'}
                  </span>
                  <span className="text-[10px] text-[#64748B]">Higher = less uniform</span>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1">
                <span className="text-[10px] text-[#64748B] uppercase font-bold">AI-Generated (AI estimate)</span>
                <div className="flex items-center justify-between">
                  <span className="text-base font-extrabold font-mono text-[#334155] dark:text-slate-200">
                    {report?.aiGeneratedProbability !== undefined ? `${report.aiGeneratedProbability}%` : '—'}
                  </span>
                  <span className="text-[10px] text-[#64748B]">Gemini's guess, not calibrated</span>
                </div>
              </div>
            </div>

            {/* EXIF Metadata Inspector */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-[#172033] dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5 font-serif">
                <Camera className="w-3.5 h-3.5 text-[#0F766E]" />
                {report?.mediaType === 'video' ? 'Video Metadata (container)' : 'EXIF Metadata (JPEG only)'}
              </h4>
              <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5 text-xs">
                <div className="flex justify-between py-1 border-b border-[#E2E5E9] dark:border-slate-800">
                  <span className="text-[#64748B]">Hardware / Sensor:</span>
                  <span className="font-bold text-[#172033] dark:text-slate-200">{[report?.exifData?.cameraMake, report?.exifData?.cameraModel].filter(Boolean).join(' ') || 'Not present'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E2E5E9] dark:border-slate-800">
                  <span className="text-[#64748B]">Software Signature:</span>
                  <span className="font-bold text-[#172033] dark:text-slate-200">{report?.exifData?.softwareUsed || 'Not present'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E2E5E9] dark:border-slate-800">
                  <span className="text-[#64748B]">Creation Date:</span>
                  <span className="font-bold text-[#172033] dark:text-slate-200">{report?.exifData?.originalDate || 'Not present'}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#E2E5E9] dark:border-slate-800">
                  <span className="text-[#64748B]">Resolution:</span>
                  <span className="font-bold text-[#172033] dark:text-slate-200">{report?.exifData?.resolution || '—'}</span>
                </div>
                {report?.exifData?.gpsCoordinates && (
                  <div className="flex justify-between py-1 border-b border-[#E2E5E9] dark:border-slate-800">
                    <span className="text-[#64748B]">GPS:</span>
                    <span className="font-bold text-[#172033] dark:text-slate-200">{report.exifData.gpsCoordinates}</span>
                  </div>
                )}
                <div className="flex justify-between py-1">
                  <span className="text-[#64748B]">Metadata Integrity:</span>
                  <span
                    className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                      report?.exifData?.metadataIntegrity === 'Modified'
                        ? 'bg-[#B45309]/10 text-[#B45309]'
                        : report?.exifData?.metadataIntegrity === 'Intact' || report?.exifData?.metadataIntegrity === 'Camera metadata'
                        ? 'bg-[#15803D]/10 text-[#15803D]'
                        : 'bg-slate-500/10 text-[#475569] dark:text-slate-300'
                    }`}
                  >
                    {report?.exifData?.metadataIntegrity || '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Reverse Context / Provenance Match */}
            <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 space-y-1.5 text-xs">
              <h4 className="text-xs font-bold text-[#172033] dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5 font-serif">
                <Calendar className="w-3.5 h-3.5 text-[#0F766E]" />
                What the Media Appears to Show (AI description)
              </h4>
              <p className="text-[#334155] dark:text-slate-300 text-xs leading-relaxed font-sans">
                {report?.reverseContextNote || 'Run an analysis to see what the media appears to show.'}
              </p>
              {report?.originalSourceUrl && (
                <a
                  href={report.originalSourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-[#0F766E] hover:underline flex items-center gap-1 pt-1 font-bold"
                >
                  <span>{report.originalEarliestDate ? `Earlier copy found: ${report.originalEarliestDate}` : 'Earlier copy found'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {/* Forensic Anomaly Flags List */}
            {report?.manipulationIndicators && report.manipulationIndicators.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[#64748B] uppercase tracking-wider block">
                  Forensic Observations:
                </span>
                <ul className="text-xs text-[#334155] dark:text-slate-300 space-y-1 list-disc list-inside font-sans">
                  {report.manipulationIndicators.map((ind, i) => (
                    <li key={i}>{ind}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Limitations Notice */}
            <div className="p-3 rounded-xl bg-[#F8F7F3] dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[11px] text-[#64748B] space-y-1">
              <span className="font-bold text-[#172033] dark:text-slate-300 flex items-center gap-1">
                <Info className="w-3 h-3 text-[#0F766E]" />
                Forensic Limitations Notice:
              </span>
              {report?.limitations?.length ? (
                <ul className="list-disc list-inside space-y-0.5">
                  {report.limitations.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              ) : (
                <p>
                  Forensic pixel analysis provides statistical likelihood based on sensor characteristics, compression matrices, and metadata.
                </p>
              )}
              {report?.analysisEngines?.length ? (
                <p className="pt-1">Engines used: {report.analysisEngines.join(', ')}</p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};



