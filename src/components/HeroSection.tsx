import React, { useState } from 'react';
import {
  Search,
  Tv,
  CheckCircle2,
  Database,
  Globe2,
  ArrowRight,
  ShieldCheck,
  BookOpen,
  FileText,
  Building2,
  Activity,
  CheckCheck,
  Layers3,
  FileSearch,
  Sparkles,
  ArrowUpRight,
} from 'lucide-react';
import { SAMPLE_CLAIMS_LIBRARY } from '../data/knowledgeBase';

interface HeroSectionProps {
  onStartVerify: (sampleQuery?: string) => void;
  onNavigate: (tab: string) => void;
}

export const HeroSection: React.FC<HeroSectionProps> = ({ onStartVerify, onNavigate }) => {
  const [activeStage, setActiveStage] = useState<number>(4); // default to 5th stage (index 4: Verification Report)
  const [hoveredStage, setHoveredStage] = useState<number | null>(null);

  const pipelineStages = [
    {
      step: 1,
      id: 'submitted-claim',
      title: 'Submitted Claim',
      status: 'Intake Active',
      statusType: 'neutral',
      desc: 'Headlines, URLs, raw statements & broadcast transcripts',
      icon: FileText,
      detail: 'Standardized intake protocol ingests raw source claims, timestamps, and multi-format metadata.',
    },
    {
      step: 2,
      id: 'claim-extraction',
      title: 'Claim Extraction',
      status: 'Analyzing',
      statusType: 'active',
      desc: 'Isolates core verifiable assertions and entities',
      icon: FileSearch,
      detail: 'Semantic decomposition filters rhetorical fluff to isolate testable factual propositions.',
    },
    {
      step: 3,
      id: 'evidence-retrieval',
      title: 'Evidence Retrieval',
      status: 'Cross-checking',
      statusType: 'active',
      desc: 'Cross-references primary records & wire archives',
      icon: Database,
      detail: 'Triangulates evidence against peer-reviewed journals, official gazettes, and historical wire dispatches.',
    },
    {
      step: 4,
      id: 'source-evaluation',
      title: 'Source Evaluation',
      status: 'Evaluated',
      statusType: 'success',
      desc: 'Audits publisher bias, corrections & provenance',
      icon: Building2,
      detail: 'Rigorous source audit reviewing transparency standards, editorial track records, and correction logs.',
    },
    {
      step: 5,
      id: 'verification-report',
      title: 'Verification Report',
      status: 'Verified',
      statusType: 'final',
      desc: 'Adjudicated verdict, confidence score & citations',
      icon: CheckCheck,
      detail: 'Final audited briefing featuring transparent reasoning, probability distribution, and verifiable citations.',
    },
  ];

  const currentSelected = hoveredStage !== null ? hoveredStage : activeStage;

  return (
    <div id="hero-section" className="relative overflow-hidden py-10 lg:py-16 editorial-paper-pattern">
      {/* Editorial Decorative Grid Guidelines (subtle 1px warm borders) */}
      <div className="absolute inset-x-0 top-0 h-px bg-[#E5E2DA]" />
      <div className="absolute inset-y-0 left-6 sm:left-12 lg:left-24 w-px bg-[#E5E2DA]/40 pointer-events-none" />
      <div className="absolute inset-y-0 right-6 sm:right-12 lg:right-24 w-px bg-[#E5E2DA]/40 pointer-events-none" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Main Hero Header Section */}
        <div className="text-center max-w-3xl mx-auto space-y-6">
          {/* Editorial Pill Tag */}
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white border border-[#E5E2DA] shadow-xs text-xs font-semibold text-[#172238] transition hover:border-[#08C8B5]/60">
            <span className="w-2 h-2 rounded-full bg-[#08C8B5] animate-subtle-pulse" />
            <ShieldCheck className="w-3.5 h-3.5 text-[#08C8B5]" />
            <span className="tracking-wide">Independent Information Verification & Fact-Checking</span>
          </div>

          {/* Editorial Serif Headline */}
          <h1 className="text-4xl sm:text-5xl lg:text-[3.75rem] font-black tracking-tight text-[#172238] leading-[1.08] sm:leading-[1.05] font-serif">
            Check the Claim.{' '}
            <span className="text-[#08C8B5] relative inline-block">
              Find the Evidence.
              <span className="absolute -bottom-1 left-0 w-full h-[2.5px] bg-[#08C8B5]/30 rounded-full" />
            </span>
          </h1>

          {/* Supporting Paragraph with High WCAG Contrast */}
          <p className="text-base sm:text-lg text-[#374151] max-w-2xl mx-auto leading-relaxed font-sans font-normal">
            TruthCheck helps you examine news, online claims, images, and other information by comparing them with available evidence and reliable sources.
          </p>

          {/* Tactile Action CTA Buttons */}
          <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
            <button
              id="hero-verify-information-btn"
              onClick={() => onStartVerify()}
              className="group relative px-6 py-3.5 rounded-xl bg-[#08C8B5] hover:bg-[#06b4a2] active:bg-[#059e8f] text-[#0D242B] font-bold text-sm transition-all duration-200 shadow-md shadow-[#08C8B5]/25 hover:shadow-lg hover:shadow-[#08C8B5]/30 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] flex items-center gap-2.5 cursor-pointer border border-[#06b4a2]"
            >
              <Search className="w-4 h-4 text-[#0D242B] group-hover:rotate-12 transition-transform duration-200" />
              <span>Verify Information</span>
              <ArrowRight className="w-4 h-4 text-[#0D242B]/80 group-hover:translate-x-0.5 transition-transform duration-200" />
            </button>

            <button
              id="hero-learn-how-btn"
              onClick={() => onNavigate('sources')}
              className="group px-6 py-3.5 rounded-xl bg-white hover:bg-[#F4F1EA] active:bg-[#EBE7DD] text-[#172238] font-bold text-sm transition-all duration-200 border-2 border-[#172238] shadow-xs hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] flex items-center gap-2.5 cursor-pointer"
            >
              <BookOpen className="w-4 h-4 text-[#172238] group-hover:scale-110 transition-transform duration-200" />
              <span>Learn How It Works</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-[#172238]/60 group-hover:text-[#172238] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
            </button>
          </div>
        </div>

        {/* Verification Pipeline: Polished Dark Navy Dashboard Module */}
        <div className="mt-14 max-w-5xl mx-auto">
          <div className="pipeline-dark-panel rounded-2xl p-5 sm:p-7 text-white relative overflow-hidden transition-all duration-300">
            {/* Top Dashboard Console Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[#283652] pb-4 mb-6 gap-3">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#08C8B5]/15 border border-[#08C8B5]/30 flex items-center justify-center text-[#08C8B5]">
                  <Activity className="w-4 h-4 animate-subtle-pulse" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#F7F5F0] tracking-wider uppercase font-serif">
                      Evidence-Based Verification Pipeline
                    </span>
                    <span className="hidden md:inline-block text-[10px] px-2 py-0.5 rounded-full bg-[#08C8B5]/20 text-[#08C8B5] font-mono font-medium border border-[#08C8B5]/30">
                      LIVE PROTOCOL
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8] font-mono tracking-tight mt-0.5">
                    REF-2026 // STANDARDIZED INVESTIGATIVE WORKFLOW
                  </p>
                </div>
              </div>

              {/* Progress Summary / Live Radar Indicator */}
              <div className="flex items-center gap-2 text-xs font-mono text-[#CBD5E1] bg-[#121B2B] px-3 py-1.5 rounded-lg border border-[#24334C] self-start sm:self-auto">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#08C8B5] opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-[#08C8B5]"></span>
                </span>
                <span>Stage {currentSelected + 1} of 5:</span>
                <span className="text-[#08C8B5] font-bold">{pipelineStages[currentSelected].title}</span>
              </div>
            </div>

            {/* Connecting Progress Track with Animated Scan Beam */}
            <div className="hidden md:block relative h-1 bg-[#24334C] rounded-full mb-6 mx-6 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#24334C] via-[#08C8B5] to-[#08C8B5] transition-all duration-500 ease-out rounded-full"
                style={{ width: `${((currentSelected + 1) / 5) * 100}%` }}
              />
              <div className="absolute inset-0 w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-scan-beam pointer-events-none" />
            </div>

            {/* 5 Distinct Pipeline Stage Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3.5">
              {pipelineStages.map((stage, idx) => {
                const Icon = stage.icon;
                const isSelected = currentSelected === idx;
                const isFinal = idx === 4;

                return (
                  <div
                    key={stage.id}
                    onClick={() => setActiveStage(idx)}
                    onMouseEnter={() => setHoveredStage(idx)}
                    onMouseLeave={() => setHoveredStage(null)}
                    className={`relative p-4 rounded-xl text-left cursor-pointer transition-all duration-200 flex flex-col justify-between group ${
                      isSelected
                        ? isFinal
                          ? 'bg-[#152538] border-2 border-[#08C8B5] shadow-lg shadow-[#08C8B5]/20 -translate-y-1'
                          : 'bg-[#1A263D] border border-[#08C8B5]/80 shadow-md shadow-[#08C8B5]/10 -translate-y-1'
                        : isFinal
                        ? 'bg-[#131F33] border border-[#08C8B5]/40 hover:border-[#08C8B5] hover:-translate-y-0.5'
                        : 'bg-[#121B2B] border border-[#24334C] hover:border-[#384C70] hover:bg-[#152136] hover:-translate-y-0.5'
                    }`}
                  >
                    {/* Active Accent Glow on Top Edge */}
                    {isSelected && (
                      <span className="absolute -top-[1px] inset-x-4 h-[2px] bg-gradient-to-r from-transparent via-[#08C8B5] to-transparent rounded-full" />
                    )}

                    <div>
                      {/* Stage Header: Step Number & Status Badge */}
                      <div className="flex items-center justify-between gap-1.5 mb-3">
                        <span className="font-mono text-[11px] font-bold text-[#94A3B8]">
                          0{stage.step}
                        </span>

                        {/* Status Indicator */}
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded font-medium ${
                            stage.statusType === 'final'
                              ? 'bg-[#08C8B5]/20 text-[#08C8B5] border border-[#08C8B5]/40'
                              : stage.statusType === 'success'
                              ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-700/50'
                              : stage.statusType === 'active'
                              ? 'bg-cyan-950/60 text-cyan-300 border border-cyan-800/50'
                              : 'bg-slate-800 text-slate-300 border border-slate-700'
                          }`}
                        >
                          {stage.status}
                        </span>
                      </div>

                      {/* Icon */}
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center mb-3 transition-colors ${
                          isSelected
                            ? isFinal
                              ? 'bg-[#08C8B5] text-[#0D242B]'
                              : 'bg-[#08C8B5]/20 text-[#08C8B5]'
                            : isFinal
                            ? 'bg-[#08C8B5]/15 text-[#08C8B5]'
                            : 'bg-[#1E2B44] text-[#94A3B8] group-hover:text-white'
                        }`}
                      >
                        <Icon className="w-4.5 h-4.5 stroke-[2]" />
                      </div>

                      {/* Stage Title */}
                      <h4
                        className={`text-xs font-bold font-serif mb-1 leading-snug transition-colors ${
                          isSelected ? 'text-[#F7F5F0]' : 'text-[#CBD5E1] group-hover:text-white'
                        }`}
                      >
                        {stage.title}
                      </h4>

                      {/* Stage Description */}
                      <p className="text-[11px] text-[#94A3B8] leading-relaxed font-sans line-clamp-2">
                        {stage.desc}
                      </p>
                    </div>

                    {/* Bottom Progress Pulse or Selection Marker */}
                    <div className="pt-3 mt-2 border-t border-[#24334C]/60 flex items-center justify-between text-[10px] font-mono text-[#64748B]">
                      <span>{isSelected ? 'Active Focus' : 'Inspect'}</span>
                      <ArrowRight
                        className={`w-3 h-3 transition-transform ${
                          isSelected ? 'text-[#08C8B5] translate-x-1' : 'group-hover:translate-x-0.5'
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Stage Detail Context Drawer */}
            <div className="mt-5 p-3.5 rounded-xl bg-[#111A2B] border border-[#24334C] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start sm:items-center gap-2.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#08C8B5] shrink-0 mt-1.5 sm:mt-0" />
                <span className="text-[#94A3B8] font-mono shrink-0">Stage Detail:</span>
                <span className="text-[#E2E8F0] font-sans font-medium">
                  {pipelineStages[currentSelected].detail}
                </span>
              </div>
              <button
                onClick={() => onStartVerify()}
                className="self-end sm:self-auto text-[11px] font-bold text-[#08C8B5] hover:text-[#21deb8] flex items-center gap-1 transition shrink-0 cursor-pointer"
              >
                <span>Run with Sample Claim</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* 1-Click Verification Test Cases Carousel / Sample Library */}
        <div className="mt-12 max-w-4xl mx-auto">
          <div className="flex items-center justify-between mb-3 border-b border-[#E5E2DA] pb-2">
            <span className="text-xs font-bold text-[#172238] flex items-center gap-2 font-serif uppercase tracking-wider">
              <Search className="w-3.5 h-3.5 text-[#08C8B5]" />
              Sample Inquiries Ready for Verification
            </span>
            <span className="text-[11px] font-mono text-[#6B7280]">
              Click any inquiry to test live
            </span>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {SAMPLE_CLAIMS_LIBRARY.slice(0, 6).map((sample, idx) => (
              <button
                key={idx}
                id={`sample-pill-${idx}`}
                onClick={() => onStartVerify(sample.input)}
                className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white hover:bg-[#F4F1EA] active:bg-[#EBE7DD] text-[#172238] border border-[#E5E2DA] hover:border-[#08C8B5] transition-all duration-150 shadow-xs hover:shadow hover:-translate-y-0.5 flex items-center gap-2 group cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#08C8B5] group-hover:scale-125 transition-transform" />
                <span className="font-semibold text-[#172238]">{sample.label}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F7F5F0] text-[#4B5563] border border-[#E5E2DA] font-mono">
                  {sample.category}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Human Editorial Capabilities Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-12">
          <div
            onClick={() => onNavigate('verify')}
            className="p-5 rounded-xl bg-white border border-[#E5E2DA] hover:border-[#08C8B5] transition-all duration-200 group cursor-pointer shadow-xs hover:shadow-md hover:-translate-y-1"
          >
            <div className="w-9 h-9 rounded-lg bg-[#08C8B5]/15 text-[#0D5C54] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
              <CheckCircle2 className="w-5 h-5 stroke-[2]" />
            </div>
            <h3 className="font-bold text-sm text-[#172238] mb-1.5 font-serif">Fact Checking</h3>
            <p className="text-xs text-[#4B5563] leading-relaxed font-sans">
              Evaluates submitted claims against official gazettes, scientific publications, and verified archives.
            </p>
          </div>

          <div
            onClick={() => onNavigate('media')}
            className="p-5 rounded-xl bg-white border border-[#E5E2DA] hover:border-[#08C8B5] transition-all duration-200 group cursor-pointer shadow-xs hover:shadow-md hover:-translate-y-1"
          >
            <div className="w-9 h-9 rounded-lg bg-[#08C8B5]/15 text-[#0D5C54] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
              <Tv className="w-5 h-5 stroke-[2]" />
            </div>
            <h3 className="font-bold text-sm text-[#172238] mb-1.5 font-serif">Media Inspection</h3>
            <p className="text-xs text-[#4B5563] leading-relaxed font-sans">
              Performs metadata analysis, compression error checks, and image origin verification.
            </p>
          </div>

          <div
            onClick={() => onNavigate('sources')}
            className="p-5 rounded-xl bg-white border border-[#E5E2DA] hover:border-[#08C8B5] transition-all duration-200 group cursor-pointer shadow-xs hover:shadow-md hover:-translate-y-1"
          >
            <div className="w-9 h-9 rounded-lg bg-[#172238]/10 text-[#172238] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
              <Building2 className="w-5 h-5 stroke-[2]" />
            </div>
            <h3 className="font-bold text-sm text-[#172238] mb-1.5 font-serif">Source Intelligence</h3>
            <p className="text-xs text-[#4B5563] leading-relaxed font-sans">
              Reviews publisher transparency, correction histories, and adherence to editorial standards.
            </p>
          </div>

          <div
            onClick={() => onNavigate('history')}
            className="p-5 rounded-xl bg-white border border-[#E5E2DA] hover:border-[#08C8B5] transition-all duration-200 group cursor-pointer shadow-xs hover:shadow-md hover:-translate-y-1"
          >
            <div className="w-9 h-9 rounded-lg bg-[#08C8B5]/15 text-[#0D5C54] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
              <FileText className="w-5 h-5 stroke-[2]" />
            </div>
            <h3 className="font-bold text-sm text-[#172238] mb-1.5 font-serif">Verification Archive</h3>
            <p className="text-xs text-[#4B5563] leading-relaxed font-sans">
              Maintains an accurate log of checked claims, supporting documents, and evidence reports.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

