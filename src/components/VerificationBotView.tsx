import React, { useState, useRef, useEffect } from 'react';
import {
  MessageSquare,
  Send,
  Mic,
  MicOff,
  Image as ImageIcon,
  Check,
  CheckCheck,
  ExternalLink,
  MoreVertical,
  RefreshCw,
  Copy,
  ShieldCheck,
} from 'lucide-react';
import { BotMessage } from '../types';
import { sendBotMessage, fileToDataUrl } from '../services/apiClient';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';

export const VerificationBotView: React.FC = () => {
  const [messages, setMessages] = useState<BotMessage[]>([
    {
      id: 'msg-welcome',
      sender: 'bot',
      timestamp: '09:00 AM',
      status: 'read',
      text: '👋 Hello! I am the TruthCheck Verification Assistant.\n\nForward any circulating message, screenshot, news link, or record an audio note to check if it is real, misleading, or a viral rumor.',
    },
    {
      id: 'msg-sample-user',
      sender: 'user',
      timestamp: '09:02 AM',
      status: 'read',
      text: 'Forwarded message: All social media apps will be completely banned by next Friday across the country! Share this urgently with all family members!',
    },
    {
      id: 'msg-sample-reply',
      sender: 'bot',
      timestamp: '09:02 AM',
      status: 'read',
      verificationCard: {
        verdict: 'LIKELY FALSE',
        confidence: 'HIGH',
        claim: 'A new government law will ban all social media platforms next month.',
        why: 'No such gazette notification exists. The Ministry of Electronics & IT confirmed this viral message is completely fabricated.',
        sources: [
          { title: 'PIB Fact Check Official Notice', publisher: 'PIB Fact Check', url: 'https://pib.gov.in' },
          { title: 'Reuters Technology Policy Report', publisher: 'Reuters', url: 'https://reuters.com' },
        ],
      },
    },
  ]);

  const [inputMessage, setInputMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isBotThinking, setIsBotThinking] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isBotThinking]);


  const handleSendMessage = async (textToSend?: string, image?: string) => {
    const text = textToSend ?? inputMessage;
    if (!text.trim() && !image) return;

    const userMsg: BotMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: 'delivered',
      text: text.trim() || undefined,
      mediaType: image ? 'image' : 'text',
      mediaUrl: image,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputMessage('');
    setIsBotThinking(true);

    try {
      const { response } = await sendBotMessage(text.trim() || undefined, image, image ? 'image' : 'text', 'en');
      setIsBotThinking(false);
      setMessages((prev) => [...prev, response]);
    } catch (e) {
      setIsBotThinking(false);
      const fallback: BotMessage = {
        id: `bot-${Date.now()}`,
        sender: 'bot',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: 'delivered',
        text: `Sorry, I couldn't verify that right now (${(e as Error).message}). Please try again shortly.`,
      };
      setMessages((prev) => [...prev, fallback]);
    }
  };

  const speech = useSpeechRecognition('en', (transcript) => handleSendMessage(transcript));

  const handleAttachImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}`,
          sender: 'bot',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          status: 'delivered',
          text: 'That image is too large. Please send one under 15 MB.',
        },
      ]);
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    // Any text typed in the box is sent as the caption / claim for the image
    handleSendMessage(inputMessage, dataUrl);
  };

  const handleCopyCard = (card: NonNullable<BotMessage['verificationCard']>, id: string) => {
    const shareText = `*TruthCheck Verification Report*\n\n*Verdict:* ${card.verdict} (Confidence: ${card.confidence})\n*Claim:* "${card.claim}"\n*Why:* ${card.why}\n\n*Official Sources:* ${card.sources.map((s) => `${s.publisher}: ${s.url}`).join('\n')}\n\n_Verified via TruthCheck_`;
    navigator.clipboard.writeText(shareText);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const sampleForwards = [
    'Drinking ionized water prevents 100% viral infections',
    'NASA warning for cosmic rays radiation tonight',
    'Central Bank emergency interest rate adjustment',
    'Free government grant registration scheme link',
  ];

  return (
    <div id="verification-bot-page" className="max-w-4xl mx-auto space-y-6 py-4 font-sans">
      {/* Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0F766E]/10 border border-[#0F766E]/20 text-[#0F766E] text-xs font-semibold">
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Verification Assistant</span>
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172033] dark:text-white tracking-tight font-serif">
          Forwarded Message Verification
        </h2>
        <p className="text-sm text-[#334155] dark:text-slate-400 max-w-xl mx-auto">
          Verify viral messages, group rumors, audio notes, and screenshot claims with shareable verification reports.
        </p>
      </div>

      {/* Quick Test Forward Chips */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="text-xs text-[#64748B] font-semibold">Test Inquiries:</span>
        {sampleForwards.map((sample, idx) => (
          <button
            key={idx}
            onClick={() => handleSendMessage(`Forwarded message: ${sample}`)}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1E293B] hover:bg-[#F8F7F3] text-[#334155] dark:text-slate-200 border border-[#E2E5E9] dark:border-slate-800 text-xs transition cursor-pointer hover:border-[#0F766E]"
          >
            "{sample}"
          </button>
        ))}
      </div>

      {/* Chat Messenger Container */}
      <div className="max-w-2xl mx-auto bg-white dark:bg-[#1E293B] rounded-3xl overflow-hidden border border-[#E2E5E9] dark:border-slate-800 shadow-sm flex flex-col h-[650px]">
        {/* Chat Header Bar */}
        <div className="p-4 bg-[#F8F7F3] dark:bg-slate-900 border-b border-[#E2E5E9] dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-10 h-10 rounded-full bg-[#0F766E] flex items-center justify-center text-white font-bold shadow-sm">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#15803D] border-2 border-white dark:border-slate-900" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-sm text-[#172033] dark:text-slate-100 font-serif">TruthCheck Assistant</span>
                <span className="text-[10px] bg-[#0F766E]/10 text-[#0F766E] px-2 py-0.5 rounded font-semibold">
                  Verified
                </span>
              </div>
              <p className="text-[11px] text-[#64748B] flex items-center gap-1">
                <span>Active &bull; Evidence-based cross-referencing</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 text-[#64748B]">
            <button className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 transition">
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Message Thread Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8F7F3] dark:bg-slate-950/60">
          {messages.map((msg) => {
            const isBot = msg.sender === 'bot';

            return (
              <div
                key={msg.id}
                className={`flex ${isBot ? 'justify-start' : 'justify-end'} animate-fadeIn`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[78%] rounded-2xl p-3.5 text-xs sm:text-sm space-y-2 shadow-sm ${
                    isBot
                      ? 'bg-white dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 text-[#172033] dark:text-slate-200 rounded-tl-sm font-sans'
                      : 'bg-[#0F766E] text-white rounded-tr-sm font-sans'
                  }`}
                >
                  {msg.mediaType === 'image' && msg.mediaUrl && (
                    <img src={msg.mediaUrl} alt="Forwarded media" className="max-h-56 rounded-xl object-contain" />
                  )}

                  {/* Normal Text Message */}
                  {msg.text && (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  )}

                  {/* Verification Card if returned by bot */}
                  {msg.verificationCard && (
                    <div className="p-3.5 rounded-xl bg-[#F8F7F3] dark:bg-slate-950 border border-[#E2E5E9] dark:border-slate-800 space-y-2.5 text-xs text-[#172033] dark:text-slate-200">
                      {/* Verdict Badge */}
                      <div className="flex items-center justify-between border-b border-[#E2E5E9] dark:border-slate-800 pb-2">
                        <span
                          className={`font-extrabold px-2.5 py-0.5 rounded text-xs ${
                            msg.verificationCard.verdict === 'LIKELY TRUE'
                              ? 'bg-[#15803D]/15 text-[#15803D]'
                              : msg.verificationCard.verdict === 'LIKELY FALSE'
                              ? 'bg-[#B91C1C]/15 text-[#B91C1C]'
                              : 'bg-[#B45309]/15 text-[#B45309]'
                          }`}
                        >
                          {msg.verificationCard.verdict}
                        </span>
                        <span className="text-[10px] text-[#64748B] font-semibold">
                          Confidence Level: <strong className="text-[#172033] dark:text-slate-200">{msg.verificationCard.confidence}</strong>
                        </span>
                      </div>

                      {/* Claim & Why */}
                      <div>
                        <span className="text-[10px] text-[#64748B] uppercase font-bold block">Claim</span>
                        <p className="font-bold text-[#172033] dark:text-slate-100 leading-snug font-serif">"{msg.verificationCard.claim}"</p>
                      </div>

                      <div>
                        <span className="text-[10px] text-[#64748B] uppercase font-bold block">Verification Summary</span>
                        <p className="text-[#334155] dark:text-slate-300 leading-relaxed text-[11px] font-sans">{msg.verificationCard.why}</p>
                      </div>

                      {/* Authoritative Sources Links */}
                      <div className="space-y-1 pt-1 border-t border-[#E2E5E9] dark:border-slate-800">
                        <span className="text-[10px] text-[#64748B] font-semibold block">Sources Reviewed:</span>
                        {msg.verificationCard.sources.map((src, i) => (
                          <a
                            key={i}
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] text-[#0F766E] hover:underline font-semibold flex items-center gap-1"
                          >
                            <span>{src.publisher}: {src.title}</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        ))}
                      </div>

                      {/* Share Button */}
                      <button
                        onClick={() => handleCopyCard(msg.verificationCard!, msg.id)}
                        className="w-full mt-2 py-2 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white font-bold text-[11px] flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer shadow-sm"
                      >
                        {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === msg.id ? 'Copied Verification Report!' : 'Copy & Share Verification'}</span>
                      </button>
                    </div>
                  )}

                  {/* Timestamp & Status tick */}
                  <div className="flex items-center justify-end gap-1 text-[10px] text-[#64748B] pt-0.5">
                    <span>{msg.timestamp}</span>
                    {!isBot && <CheckCheck className="w-3 h-3 text-white/80" />}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Bot Thinking Animation Indicator */}
          {isBotThinking && (
            <div className="flex justify-start animate-fadeIn">
              <div className="p-3 rounded-2xl rounded-tl-sm bg-white dark:bg-slate-900 border border-[#E2E5E9] dark:border-slate-800 flex items-center gap-2 text-xs text-[#64748B]">
                <RefreshCw className="w-3.5 h-3.5 text-[#0F766E] animate-spin" />
                <span>Checking evidence registries & official records...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Recording Indicator Overlay */}
        {(speech.isListening || speech.error) && (
          <div className="p-2.5 bg-red-50 dark:bg-rose-950/40 border-t border-red-200 text-red-800 dark:text-rose-300 text-xs flex items-center justify-between px-4">
            <div className="flex items-center gap-2 font-semibold">
              {speech.isListening && <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping" />}
              <span>
                {speech.isListening
                  ? speech.interim
                    ? `"${speech.interim}" — tap mic to send`
                    : 'Listening... speak now, then tap mic to send.'
                  : speech.error}
              </span>
            </div>
            <button
              onClick={() => speech.stop()}
              className="text-[#64748B] hover:text-[#172033] text-[11px] underline font-bold"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Bottom Input Area */}
        <div className="p-3 bg-[#F8F7F3] dark:bg-slate-900 border-t border-[#E2E5E9] dark:border-slate-800 flex items-center gap-2">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isBotThinking}
            className="p-2 rounded-xl text-[#64748B] hover:text-[#172033] hover:bg-slate-200 transition cursor-pointer disabled:opacity-40"
            title="Attach image / screenshot (text in the box is sent as its caption)"
          >
            <ImageIcon className="w-5 h-5" />
          </button>
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAttachImage} />

          <input
            type="text"
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isBotThinking) handleSendMessage();
            }}
            placeholder="Type or paste a message to verify..."
            className="flex-1 bg-white dark:bg-slate-950 border border-[#E2E5E9] dark:border-slate-800 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-[#172033] dark:text-slate-100 placeholder-[#94A3B8] focus:outline-none focus:border-[#0F766E]"
          />

          <button
            onClick={speech.isListening ? speech.stop : speech.start}
            disabled={!speech.isSupported || isBotThinking}
            className={`p-2.5 rounded-xl transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              speech.isListening
                ? 'bg-red-600 text-white animate-pulse'
                : 'bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#334155] border border-[#E2E5E9] dark:border-slate-700'
            }`}
            title={!speech.isSupported ? 'Voice input not supported in this browser' : speech.isListening ? 'Stop and send' : 'Speak a message'}
          >
            {speech.isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#0F766E]" />}
          </button>

          <button
            onClick={() => handleSendMessage()}
            disabled={!inputMessage.trim() || isBotThinking}
            className="p-2.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-40 text-white transition active:scale-95 cursor-pointer shadow-sm"
            title="Send Message"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

