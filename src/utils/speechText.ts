import { VerificationResult, Verdict, Confidence } from '../types';

/**
 * Text for "Listen to the verdict": what the browser's speech engine reads aloud, in the result's language.
 * The summary is already written in that language by the verification, so only the fixed phrases and the verdict
 * names are translated here. Pure function (no browser APIs), so it can be tested on the server.
 */

/** BCP-47 tag for the speech engine. Hinglish is Hindi written in Latin letters, which an Indian English voice reads best. */
export const SPEECH_LANG: Record<string, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  hinglish: 'en-IN',
  bn: 'bn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  mr: 'mr-IN',
};

interface Phrases {
  verdict: Record<Verdict, string>;
  confidence: Record<Confidence, string>;
  /** "{verdict}, {confidence} confidence." */
  headline: (verdict: string, confidence: string) => string;
  claim: string;
  warnings: (n: number, labels?: string) => string;
  closing: string;
  fromMemory: string;
}

const EN: Phrases = {
  verdict: {
    'LIKELY TRUE': 'Likely true',
    'LIKELY FALSE': 'Likely false',
    MISLEADING: 'Misleading',
    'PARTIALLY TRUE': 'Partially true',
    UNVERIFIED: 'Unverified',
    OPINION: 'Opinion',
    SATIRE: 'Satire',
    'MANIPULATED MEDIA': 'Manipulated media',
  },
  confidence: { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' },
  headline: (v, c) => `TruthCheck verdict: ${v}, ${c} confidence.`,
  claim: 'The claim',
  warnings: (n, labels) => `${n === 1 ? 'One warning sign' : `${n} warning signs`} in this message${labels ? `: ${labels}` : ''}.`,
  closing: 'Please read the sources before you share this message.',
  fromMemory: 'This rumour was checked before, and that result is being shown.',
};

const HI: Phrases = {
  verdict: {
    'LIKELY TRUE': 'शायद सच',
    'LIKELY FALSE': 'शायद झूठ',
    MISLEADING: 'भ्रामक',
    'PARTIALLY TRUE': 'आंशिक रूप से सच',
    UNVERIFIED: 'पुष्टि नहीं हो सकी',
    OPINION: 'राय',
    SATIRE: 'व्यंग्य',
    'MANIPULATED MEDIA': 'छेड़छाड़ किया गया मीडिया',
  },
  confidence: { HIGH: 'उच्च', MEDIUM: 'मध्यम', LOW: 'कम' },
  headline: (v, c) => `ट्रुथचेक का नतीजा: ${v}, भरोसा ${c}।`,
  claim: 'दावा',
  warnings: (n, labels) => `इस मैसेज में ${n} चेतावनी संकेत${labels ? `: ${labels}` : ''}।`,
  closing: 'कृपया शेयर करने से पहले स्रोत ज़रूर पढ़ें।',
  fromMemory: 'यह अफ़वाह पहले भी जाँची गई थी, और वही नतीजा दिखाया जा रहा है।',
};

const HINGLISH: Phrases = {
  ...EN,
  verdict: {
    'LIKELY TRUE': 'Shayad sach',
    'LIKELY FALSE': 'Shayad jhooth',
    MISLEADING: 'Bhramak, yaani misleading',
    'PARTIALLY TRUE': 'Aadha sach',
    UNVERIFIED: 'Confirm nahi ho saka',
    OPINION: 'Raay',
    SATIRE: 'Vyangya',
    'MANIPULATED MEDIA': 'Edit kiya hua media',
  },
  confidence: { HIGH: 'high', MEDIUM: 'medium', LOW: 'low' },
  headline: (v, c) => `TruthCheck ka result: ${v}, ${c} confidence.`,
  claim: 'Daava',
  warnings: (n, labels) => `Is message mein ${n} warning sign${labels ? `: ${labels}` : ''}.`,
  closing: 'Share karne se pehle sources zaroor padhein.',
  fromMemory: 'Yeh afwaah pehle bhi check ki gayi thi, wahi result dikhaya ja raha hai.',
};

const BN: Phrases = {
  verdict: {
    'LIKELY TRUE': 'সম্ভবত সত্য',
    'LIKELY FALSE': 'সম্ভবত মিথ্যা',
    MISLEADING: 'বিভ্রান্তিকর',
    'PARTIALLY TRUE': 'আংশিক সত্য',
    UNVERIFIED: 'যাচাই করা যায়নি',
    OPINION: 'মতামত',
    SATIRE: 'ব্যঙ্গ',
    'MANIPULATED MEDIA': 'কারসাজি করা মিডিয়া',
  },
  confidence: { HIGH: 'উচ্চ', MEDIUM: 'মাঝারি', LOW: 'কম' },
  headline: (v, c) => `ট্রুথচেকের ফলাফল: ${v}, আস্থা ${c}।`,
  claim: 'দাবি',
  warnings: (n) => `এই বার্তায় ${n}টি সতর্কতা চিহ্ন আছে।`,
  closing: 'শেয়ার করার আগে অনুগ্রহ করে সূত্রগুলো পড়ুন।',
  fromMemory: 'এই গুজবটি আগেও যাচাই করা হয়েছিল, সেই ফলাফল দেখানো হচ্ছে।',
};

const TA: Phrases = {
  verdict: {
    'LIKELY TRUE': 'பெரும்பாலும் உண்மை',
    'LIKELY FALSE': 'பெரும்பாலும் பொய்',
    MISLEADING: 'தவறாக வழிநடத்தும் தகவல்',
    'PARTIALLY TRUE': 'பகுதியளவு உண்மை',
    UNVERIFIED: 'உறுதிப்படுத்த முடியவில்லை',
    OPINION: 'கருத்து',
    SATIRE: 'நையாண்டி',
    'MANIPULATED MEDIA': 'மாற்றப்பட்ட ஊடகம்',
  },
  confidence: { HIGH: 'அதிக', MEDIUM: 'நடுத்தர', LOW: 'குறைந்த' },
  headline: (v, c) => `ட்ரூத்செக் முடிவு: ${v}, ${c} நம்பகத்தன்மை.`,
  claim: 'கூற்று',
  warnings: (n) => `இந்தச் செய்தியில் ${n} எச்சரிக்கை அறிகுறிகள் உள்ளன.`,
  closing: 'பகிர்வதற்கு முன் ஆதாரங்களைப் படிக்கவும்.',
  fromMemory: 'இந்த வதந்தி முன்பே சரிபார்க்கப்பட்டது, அந்த முடிவு காட்டப்படுகிறது.',
};

const TE: Phrases = {
  verdict: {
    'LIKELY TRUE': 'బహుశా నిజం',
    'LIKELY FALSE': 'బహుశా అబద్ధం',
    MISLEADING: 'తప్పుదారి పట్టించేది',
    'PARTIALLY TRUE': 'పాక్షికంగా నిజం',
    UNVERIFIED: 'ధృవీకరించలేకపోయాం',
    OPINION: 'అభిప్రాయం',
    SATIRE: 'వ్యంగ్యం',
    'MANIPULATED MEDIA': 'మార్చబడిన మీడియా',
  },
  confidence: { HIGH: 'అధిక', MEDIUM: 'మధ్యస్థ', LOW: 'తక్కువ' },
  headline: (v, c) => `ట్రూత్‌చెక్ ఫలితం: ${v}, ${c} నమ్మకం.`,
  claim: 'వాదన',
  warnings: (n) => `ఈ సందేశంలో ${n} హెచ్చరిక సంకేతాలు ఉన్నాయి.`,
  closing: 'షేర్ చేసే ముందు దయచేసి మూలాలను చదవండి.',
  fromMemory: 'ఈ పుకారును ఇంతకు ముందే పరిశీలించాం, ఆ ఫలితం చూపిస్తున్నాం.',
};

const MR: Phrases = {
  verdict: {
    'LIKELY TRUE': 'बहुधा खरे',
    'LIKELY FALSE': 'बहुधा खोटे',
    MISLEADING: 'दिशाभूल करणारे',
    'PARTIALLY TRUE': 'अंशतः खरे',
    UNVERIFIED: 'पडताळणी होऊ शकली नाही',
    OPINION: 'मत',
    SATIRE: 'उपहास',
    'MANIPULATED MEDIA': 'फेरफार केलेले माध्यम',
  },
  confidence: { HIGH: 'उच्च', MEDIUM: 'मध्यम', LOW: 'कमी' },
  headline: (v, c) => `ट्रुथचेकचा निकाल: ${v}, विश्वास ${c}.`,
  claim: 'दावा',
  warnings: (n) => `या संदेशात ${n} धोक्याचे संकेत आहेत.`,
  closing: 'शेअर करण्यापूर्वी कृपया स्रोत वाचा.',
  fromMemory: 'ही अफवा आधीही तपासली होती, तोच निकाल दाखवला जात आहे.',
};

const PHRASES: Record<string, Phrases> = { en: EN, hi: HI, hinglish: HINGLISH, bn: BN, ta: TA, te: TE, mr: MR };

/** Red-flag labels exist in English and Hindi only; other languages hear the number of warning signs. */
const LABELS_SPOKEN = new Set(['en', 'hi', 'hinglish']);

const clean = (s: string) =>
  (s || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#`>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function firstSentences(text: string, maxChars: number): string {
  const t = clean(text);
  if (t.length <= maxChars) return t;
  const parts = t.split(/(?<=[.!?।])\s+/);
  let out = '';
  for (const p of parts) {
    if ((out + ' ' + p).trim().length > maxChars) break;
    out = (out + ' ' + p).trim();
  }
  return out || t.slice(0, maxChars).replace(/\s+\S*$/, '') + '…';
}

export interface SpeechText {
  /** BCP-47 language tag for the voice, e.g. "hi-IN". */
  lang: string;
  /** Sentences to read in order (short pieces avoid browsers cutting off long speech). */
  parts: string[];
}

/** What to read aloud for a verification result. */
export function buildSpeechText(result: VerificationResult): SpeechText {
  const code = PHRASES[result.language] ? result.language : 'en';
  const p = PHRASES[code];
  const verdict = p.verdict[result.verdict] || result.verdict;
  const parts: string[] = [p.headline(verdict, p.confidence[result.confidence] || p.confidence.LOW)];
  if (result.rumourMatch?.reused) parts.push(p.fromMemory);
  if (result.claim && result.claim !== result.inputContent) parts.push(`${p.claim}: ${firstSentences(result.claim, 220)}`);
  if (result.summary) parts.push(...firstSentences(result.summary, 600).split(/(?<=[.!?।])\s+/).filter(Boolean));
  const flags = result.redFlags || [];
  if (flags.length) {
    parts.push(p.warnings(flags.length, LABELS_SPOKEN.has(code) ? flags.slice(0, 4).map((f) => f.label).join(', ') : undefined));
  }
  parts.push(p.closing);
  return { lang: SPEECH_LANG[code], parts: parts.map(clean).filter(Boolean) };
}
