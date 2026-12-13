/**
 * Red flags: manipulation tactics that rumours and scams use to get forwarded, found by pattern rules in English,
 * Hinglish and Hindi. No AI is used, so they are available instantly and even when every AI model is down.
 *
 * A red flag is a warning sign, not proof: a true message can say "urgent", and a false one can be calm. The result
 * page says so next to the list.
 */
import type { RedFlag, RedFlagKind } from '../src/types';

interface Rule {
  kind: RedFlagKind;
  label: { en: string; hi: string };
  explanation: { en: string; hi: string };
  patterns: RegExp[];
}

// \b does not work around Devanagari, so Hindi patterns are written without it.
const RULES: Rule[] = [
  {
    kind: 'urgency',
    label: { en: 'False urgency', hi: 'झूठी जल्दबाज़ी' },
    explanation: {
      en: 'Pressure to act "now" or "before midnight" leaves no time to check. Real announcements rarely come with a countdown.',
      hi: '"अभी" या "आधी रात से पहले" जैसा दबाव जाँच का समय नहीं देता। असली घोषणाएँ शायद ही कभी उलटी गिनती के साथ आती हैं।',
    },
    patterns: [
      /\b(urgent(ly)?|immediately|right now|act now|asap|hurry|last chance|only today|today only|before (it'?s too late|midnight|tonight|tomorrow)|within \d+ (hours?|minutes?)|expires? (today|tonight|soon)|time is running out)\b/gi,
      /\b(jaldi|turant|abhi ke abhi|aaj raat tak|aaj hi)\b/gi,
      /(तुरंत|जल्दी करें|जल्दी से|अभी तुरंत|आज रात तक|आज ही|आखिरी मौका)/g,
    ],
  },
  {
    kind: 'chain_forward',
    label: { en: 'Pressure to forward', hi: 'आगे भेजने का दबाव' },
    explanation: {
      en: 'Asking you to forward to many people or groups is how chain messages spread. Reliable news does not need you to share it to be true.',
      hi: 'कई लोगों या ग्रुप में भेजने को कहना चेन मैसेज फैलाने का तरीका है। सच्ची खबर को सच होने के लिए आपके शेयर की ज़रूरत नहीं होती।',
    },
    patterns: [
      /\b(forward|share|send|pass)( this| it)?( message)? (to|with) (all|everyone|every one|your (friends|family|contacts|groups)|\d+ (people|friends|groups|contacts)|as many)\b/gi,
      /\b(please |pls |plz )?(forward|share) (it |this )?(maximum|max|as much as possible|widely)\b/gi,
      /\b(forwarded as received|don'?t break (the|this) chain|share before (it is|it'?s) deleted|spread the word)\b/gi,
      /\b(sabko bhejo|sab ko bhejo|aage bhejo|forward karo|share karo|zyada se zyada (share|forward))\b/gi,
      /(सभी को भेजें|सबको भेजें|आगे भेजें|ज़्यादा से ज़्यादा शेयर|ज्यादा से ज्यादा शेयर|अधिक से अधिक शेयर|फॉरवर्ड करें|शेयर करें)/g,
    ],
  },
  {
    kind: 'vague_authority',
    label: { en: 'Vague or unnamed authority', hi: 'अस्पष्ट या बेनाम स्रोत' },
    explanation: {
      en: '"Doctors say" or "a friend in the police" names no one you can check. Real claims name the person, office or document.',
      hi: '"डॉक्टरों का कहना है" या "पुलिस में एक दोस्त" किसी ऐसे का नाम नहीं लेते जिसे जाँचा जा सके। असली दावे व्यक्ति, दफ़्तर या दस्तावेज़ का नाम बताते हैं।',
    },
    patterns: [
      /\b(doctors|scientists|experts|researchers|officials|sources|engineers) (say|said|have said|confirm(ed)?|warn(ed)?|claim|revealed?)\b/gi,
      /\b(according to (sources|experts|doctors|a report|reports))\b/gi,
      /\b(my|a) (friend|relative|cousin|uncle|neighbou?r)('s \w+)? (who )?(works?|working) (in|at|for)\b/gi,
      /\b(received from|message from) (a |an )?(doctor|police officer|army officer|bank employee|government employee)\b/gi,
      /(डॉक्टरों का कहना|डॉक्टरों ने बताया|वैज्ञानिकों का कहना|विशेषज्ञों का कहना|सूत्रों के अनुसार|सूत्रों का कहना)/g,
    ],
  },
  {
    kind: 'free_money',
    label: { en: 'Too-good-to-be-true offer', hi: 'बहुत अच्छा ऑफ़र, सच होना मुश्किल' },
    explanation: {
      en: 'Free money, recharges, gifts or prizes are a common bait for scams and fake schemes. Government schemes are announced on official sites, not in forwards.',
      hi: 'मुफ़्त पैसे, रिचार्ज, उपहार या इनाम ठगी और फ़र्ज़ी योजनाओं का आम लालच हैं। सरकारी योजनाएँ आधिकारिक वेबसाइटों पर घोषित होती हैं, फ़ॉरवर्ड में नहीं।',
    },
    patterns: [
      /\b(free (recharge|data|laptop|scooty|mobile|phone|gift|money|ration|gas cylinder)|you (have )?won|winner|lottery|lucky draw|claim (your|the) (prize|reward|gift)|cash ?back of|will be (credited|deposited|transferred) (to|in|into) (your|every|all))\b/gi,
      /(₹|rs\.?|inr|rupees?) ?\d[\d,]* (will be|to be|is being) (credited|deposited|given|transferred)\b/gi,
      /\b(muft|free me|paise milenge|khate me paise)\b/gi,
      /(मुफ़्त|मुफ्त|फ्री रिचार्ज|फ़्री रिचार्ज|खाते में पैसे|इनाम जीत|लॉटरी)/g,
    ],
  },
  {
    kind: 'personal_details',
    label: { en: 'Asks for personal or bank details', hi: 'निजी या बैंक जानकारी माँगना' },
    explanation: {
      en: 'Requests for an OTP, PIN, KYC update or Aadhaar number, or a threat that your account will be blocked, are signs of a scam. Banks never ask for these by message.',
      hi: 'OTP, PIN, KYC अपडेट या आधार नंबर माँगना, या खाता बंद होने की धमकी ठगी के संकेत हैं। बैंक कभी मैसेज से ये जानकारी नहीं माँगते।',
    },
    patterns: [
      /\b(share|send|enter|confirm|verify|update) (your |the )?(otp|pin|cvv|password|kyc|aadhaa?r( number)?|pan( card)?|bank details|card details)\b/gi,
      /\b(account|sim|card|number|connection) (will be|is being|has been) (blocked|suspended|deactivated|closed|disconnected)\b/gi,
      /\b(kyc (update|expired|pending)|complete (your )?kyc)\b/gi,
      /(ओटीपी|खाता बंद|केवाईसी|KYC अपडेट)/g,
    ],
  },
  {
    kind: 'suspicious_link',
    label: { en: 'Hidden or suspicious link', hi: 'छिपा हुआ या संदिग्ध लिंक' },
    explanation: {
      en: 'Shortened links hide where they really go, and odd domains can imitate real ones. Open official sites by typing their address yourself.',
      hi: 'छोटे किए गए लिंक असली पता छिपाते हैं, और अजीब डोमेन असली वेबसाइटों की नकल कर सकते हैं। आधिकारिक साइट का पता खुद टाइप करके खोलें।',
    },
    patterns: [
      /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|ow\.ly|tiny\.cc|rebrand\.ly)\/\S+/gi,
      /\bhttps?:\/\/[^\s/]+\.(xyz|top|click|loan|win|work|buzz|icu|rest|gq|tk|ml|cf)(\/\S*)?/gi,
      /\b(click (on )?(the |this )?(link|here) (to|and) (get|claim|apply|register|check|win))\b/gi,
    ],
  },
  {
    kind: 'fear',
    label: { en: 'Fear or shock language', hi: 'डर या सनसनी फैलाने वाली भाषा' },
    explanation: {
      en: 'Shocking, frightening wording makes people share before thinking. Strong emotion is a reason to slow down and check.',
      hi: 'चौंकाने वाले, डराने वाले शब्द लोगों से बिना सोचे शेयर करवाते हैं। तेज़ भावना रुककर जाँचने का कारण है।',
    },
    patterns: [
      /\b(shocking|shocked|horrifying|terrifying|you won'?t believe|must watch|must see|deadly|dangerous for (all|everyone|your family)|will die|killing people|massive alert|red alert|breaking[!:]+)\b/gi,
      /(चौंकाने वाला|खतरनाक|ख़तरनाक|मौत हो सकती|लोग मर रहे|सावधान रहें|बड़ी खबर|अलर्ट)/g,
    ],
  },
  {
    kind: 'secrecy',
    label: { en: '"They don\'t want you to know"', hi: '"वे नहीं चाहते कि आपको पता चले"' },
    explanation: {
      en: 'Claims that the media or government is hiding something make any lack of evidence look like proof. If it were real, reliable outlets would report it.',
      hi: 'मीडिया या सरकार के कुछ छिपाने के दावे सबूत की कमी को ही सबूत जैसा दिखाते हैं। अगर यह सच होता, तो भरोसेमंद समाचार इसे बताते।',
    },
    patterns: [
      /\b(media (won'?t|will not|doesn'?t|does not|isn'?t|is not) (show|tell|report)|(they|government|govt) (don'?t|doesn'?t|do not|does not) want (you|us|people) to know|hidden truth|what they are hiding|banned (video|news|information)|before (it|this) (gets|is) (deleted|removed|banned)|suppressed)\b/gi,
      /(मीडिया नहीं दिखाएगा|मीडिया नहीं दिखा रहा|सच छिपाया|डिलीट होने से पहले|बैन होने से पहले)/g,
    ],
  },
  {
    kind: 'miracle_cure',
    label: { en: 'Miracle cure or health promise', hi: 'चमत्कारी इलाज का दावा' },
    explanation: {
      en: 'Simple home remedies that "cure" serious diseases are among the most common false forwards. Real treatments are tested and announced by health authorities.',
      hi: 'गंभीर बीमारियों को "ठीक" करने वाले घरेलू नुस्खे सबसे आम झूठे फ़ॉरवर्ड में से हैं। असली इलाज परखे जाते हैं और स्वास्थ्य विभाग उनकी घोषणा करता है।',
    },
    patterns: [
      /\b(cures?|curing|kills?|destroys?|eliminates?|prevents?) (the )?(cancer|diabetes|covid(-19)?|corona ?(virus)?|virus|dengue|kidney stones?|heart (disease|attack)s?|all diseases|every disease)\b/gi,
      /\b(100 ?% (cure|guaranteed|effective)|miracle (cure|remedy|drink)|no need (for|of) (medicine|doctors?|surgery))\b/gi,
      /(रामबाण|चमत्कारी इलाज|कैंसर ठीक|शुगर ख़त्म|शुगर खत्म|वायरस मर जाता|100% इलाज)/g,
    ],
  },
];

const SHOUTING = {
  kind: 'shouting' as const,
  label: { en: 'Shouting and excess punctuation', hi: 'बड़े अक्षर और ज़्यादा विस्मयादिबोधक चिह्न' },
  explanation: {
    en: 'ALL CAPITALS and rows of !!! are used to grab attention. Official notices and news reports are written calmly.',
    hi: 'सारे बड़े अक्षर और !!! जैसे चिह्न ध्यान खींचने के लिए इस्तेमाल होते हैं। आधिकारिक सूचनाएँ और खबरें शांत भाषा में लिखी जाती हैं।',
  },
};

function shoutingExcerpts(text: string): string[] {
  const out: string[] = [];
  const bangs = text.match(/[!?]{3,}/g);
  if (bangs) out.push(bangs[0]);
  const words = text.match(/\b[A-Za-z]{3,}\b/g) || [];
  const caps = words.filter((w) => w === w.toUpperCase() && !/^(RBI|WHO|PIB|NASA|ISRO|UPI|OTP|KYC|PAN|SBI|GST|COVID|BJP|INC|AAP|USA|UAE|ATM|SIM|PDF|URL|NDTV|BBC|CEO|IAS|IPS|CBI|NIA|UIDAI|NPCI|ICMR|AIIMS)$/.test(w));
  // Several shouted words that make up a real share of the message
  if (caps.length >= 3 && caps.length / Math.max(words.length, 1) >= 0.3) out.push(caps.slice(0, 4).join(' '));
  return out;
}

function pick(lang: string, v: { en: string; hi: string }): string {
  return lang === 'hi' ? v.hi : v.en;
}

/** Finds manipulation tactics in a message. `language` chooses the label language (Hindi or English). */
export function detectRedFlags(text: string, language = 'en'): RedFlag[] {
  if (!text || typeof text !== 'string') return [];
  const sample = text.slice(0, 5000);
  const flags: RedFlag[] = [];
  for (const rule of RULES) {
    const found = new Set<string>();
    for (const re of rule.patterns) {
      for (const m of sample.matchAll(re)) {
        const t = m[0].trim();
        if (t) found.add(t.length > 60 ? t.slice(0, 57) + '...' : t);
        if (found.size >= 3) break;
      }
    }
    if (found.size) {
      flags.push({ kind: rule.kind, label: pick(language, rule.label), explanation: pick(language, rule.explanation), excerpts: [...found] });
    }
  }
  const shout = shoutingExcerpts(sample);
  if (shout.length) flags.push({ kind: SHOUTING.kind, label: pick(language, SHOUTING.label), explanation: pick(language, SHOUTING.explanation), excerpts: shout });
  return flags;
}
