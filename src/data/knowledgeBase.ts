import { SourceProfile, SupportedLanguage } from '../types';

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: 'en', name: 'English', nativeName: 'English', sampleQuery: 'A new government law will ban all social media platforms next month.', region: 'Global' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', sampleQuery: 'सरकार ने सभी सोशल मीडिया ऐप्स पर अगले महीने से पूरी तरह प्रतिबंध लगाने का आदेश जारी किया है।', region: 'India' },
  { code: 'hinglish', name: 'Hinglish', nativeName: 'Hinglish (Hindi-English)', sampleQuery: 'Ye news sach hai kya? Government ne ye rule actually announce kiya hai ki sab social media ban hoga?', region: 'South Asia / Diaspora' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', sampleQuery: 'পরবর্তী মাস থেকে সমস্ত সোশ্যাল মিডিয়া প্ল্যাটফর্ম নিষিদ্ধ করার নতুন সরকারি নিয়ম জারি করা হয়েছে।', region: 'India / Bangladesh' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', sampleQuery: 'அடுத்த மாதம் முதல் அனைத்து சமூக ஊடக செயலிகளுக்கும் அரசு தடை விதித்துள்ளதாக தகவல் பரவுகிறது.', region: 'India / Sri Lanka / Singapore' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', sampleQuery: 'వచ్చే నెల నుంచి అన్ని సోషల్ మీడియా యాప్‌లను ప్రభుత్వం నిషేధిస్తుందని నోటిఫికేషన్ విడుదలైంది.', region: 'India' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', sampleQuery: 'पुढील महिन्यापासून सर्व सोशल मीडिया प्लॅटफॉर्मवर बंदी घालण्याचा सरकारचा नवीन नियम लागू होणार आहे.', region: 'India' },
];

/**
 * Curated source profiles: checkable facts only. No reliability, citation or correction scores are stored,
 * because TruthCheck has no data to compute them. Usage numbers come from real verifications at runtime
 * (GET /api/sources/usage). IFCN status expires, so the UI links to the official signatory list.
 */
export const IFCN_SIGNATORIES_URL = 'https://ifcncodeofprinciples.poynter.org/signatories';

export const CURATED_SOURCES: SourceProfile[] = [
  {
    id: 'src-who',
    publisher: 'World Health Organization (WHO)',
    domain: 'who.int',
    sourceType: 'Academic / Scientific',
    ownership: 'United Nations specialized agency for international public health',
    foundedYear: 1948,
    ifcnSignatory: false, // a health agency, not a fact-checking organization
    description: 'UN agency for international public health. Publishes health guidance and myth-busting pages on common health misinformation.',
  },
  {
    id: 'src-reuters',
    publisher: 'Reuters Fact Check',
    domain: 'reuters.com',
    sourceType: 'Fact-Checking Organization',
    ownership: 'Thomson Reuters',
    foundedYear: 1851,
    ifcnSignatory: true,
    description: 'Fact-checking unit of the Reuters news agency (agency founded 1851).',
  },
  {
    id: 'src-ap',
    publisher: 'Associated Press (AP Fact Check)',
    domain: 'apnews.com',
    sourceType: 'News Agency',
    ownership: 'Not-for-profit news cooperative',
    foundedYear: 1846,
    ifcnSignatory: true,
    description: 'Fact-checking desk of the Associated Press news cooperative.',
  },
  {
    id: 'src-pib',
    publisher: 'PIB Fact Check (Press Information Bureau)',
    domain: 'pib.gov.in',
    sourceType: 'Government / Public Record',
    ownership: 'Ministry of Information and Broadcasting, Government of India',
    foundedYear: 1919,
    ifcnSignatory: false, // government unit; IFCN does not accredit state-controlled organizations
    description: 'Government of India unit that checks claims about central government ministries, departments and schemes.',
  },
  {
    id: 'src-snopes',
    publisher: 'Snopes',
    domain: 'snopes.com',
    sourceType: 'Fact-Checking Organization',
    ownership: 'Snopes Media Group Inc.',
    foundedYear: 1994,
    // ifcnSignatory left unset: a past signatory whose current status could not be confirmed
    description: 'Independent fact-checking website, started in 1994 as a reference on urban legends.',
  },
  {
    id: 'src-theonion',
    publisher: 'The Onion',
    domain: 'theonion.com',
    sourceType: 'Satire / Parody',
    ownership: 'Global Tetrahedron LLC',
    foundedYear: 1988,
    ifcnSignatory: false,
    description: 'Satirical news publication. Its stories are written as parody and are not factual news.',
  },
];

/**
 * IDs of the demo "pre-indexed" verifications that older versions seeded into the database. Those records contained
 * invented evidence, URLs and forensic numbers, so they were removed; the server deletes any that remain on startup.
 */
export const LEGACY_DEMO_VERIFICATION_IDS = ['tl-ver-101', 'tl-ver-102', 'tl-ver-103', 'tl-ver-104', 'tl-ver-105', 'tl-ver-106', 'tl-ver-107', 'tl-ver-108'];

export const SAMPLE_CLAIMS_LIBRARY = [
  {
    category: 'Political / Regulatory',
    label: 'Social Media Blanket Ban',
    input: 'A new government law will ban all social media platforms next month.',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Scientific / Medical',
    label: 'Viral Hydration Miracle Cure',
    input: 'NASA confirms that drinking 4 liters of ionized water daily prevents 100% of respiratory viral infections.',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Economic / Verified',
    label: 'Central Bank Rate Decision',
    input: 'Central bank raises benchmark interest rate by 25 basis points to stabilize consumer price inflation.',
    type: 'text',
    expectedVerdict: 'LIKELY TRUE',
  },
  {
    category: 'Multilingual / Hinglish',
    label: '₹10,000 Govt Free Allowance Scam',
    input: 'Ye news sach hai kya? Government ne sabhi citizens ko free Rs 10,000 allowance approve kiya hai via this link?',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Regional / Hindi',
    label: 'स्कूलों की 3 महीने की छुट्टी का फर्जी आदेश',
    input: 'शिक्षा मंत्रालय ने भीषण गर्मी के कारण देशभर के सभी स्कूलों को 3 महीने के लिए बंद करने का आदेश जारी किया है।',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Regional / Tamil',
    label: 'மின் கட்டண தள்ளுபடி வதந்தி',
    input: 'அனைத்து வீடுகளுக்கும் அடுத்த மாதம் முதல் இலவச மின்சாரம் வழங்கப்படும் என அரசு அறிவித்துள்ளது.',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Regional / Bengali',
    label: 'নতুন সরকারি অনুদান ঘোষণা',
    input: 'প্রতিটি পরিবারের জন্য সরাসরি ২০ হাজার টাকা ব্যাংক অ্যাকাউন্টে পাঠানোর সিদ্ধান্ত নিয়েছে কেন্দ্র।',
    type: 'text',
    expectedVerdict: 'LIKELY FALSE',
  },
  {
    category: 'Satire / Parody',
    label: 'Alpha Centauri Classical Music',
    input: 'Scientists announce discovery of intelligent alien civilization broadcasting classical piano melodies from Alpha Centauri.',
    type: 'text',
    expectedVerdict: 'SATIRE',
  },
  {
    category: 'Subjective / Opinion',
    label: 'Classical vs Modern Architecture',
    input: 'In my personal view, modern classical architecture from the 19th century is aesthetically superior to contemporary brutalist glass skyscrapers.',
    type: 'text',
    expectedVerdict: 'OPINION',
  },
  {
    category: 'Digital / Media Forensics',
    label: 'Futuristic Electric Plane Photo',
    input: 'https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=1200&q=80',
    type: 'image',
    expectedVerdict: 'MANIPULATED MEDIA',
  },
  {
    category: 'Conspiracy / Unverified',
    label: 'Secret 2021 AGI Deployment',
    input: 'Secret closed-door summit between tech executives concluded that artificial general intelligence was secretly deployed in 2021.',
    type: 'text',
    expectedVerdict: 'UNVERIFIED',
  },
];
