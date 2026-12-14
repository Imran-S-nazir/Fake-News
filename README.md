# TruthCheck — Evidence-Based News Verification

Full-stack fake-news / misinformation checker: React + Vite frontend, Express + SQLite backend,
Gemini for claim analysis and vision, and a Python (OpenCV + PyWavelets) worker for pixel forensics.

## Features

- **Verify text** claims, **article URLs** (the server fetches and reads the article), **images**, **videos** and **voice notes** (URL or file upload)
- **Media forensics**: image noise-level analysis (not camera identification), Error Level Analysis heatmap, EXIF metadata, video frame anomalies, and AI visual inspection
- **Multilingual** checks (English, Hindi, Hinglish, Bengali, Tamil, Telugu, Marathi), with answers in the chosen language
- **Social post scanner** and a **WhatsApp-style verification bot** (text, image attachments, voice input)
- **Shareable result card**: the **Share** button on a verification result or a Media Forensics report makes an image card (verdict, claim or checked image, short
  reason, top sources or the signals that ran, an honest caveat) plus WhatsApp-formatted text, made in the browser (nothing uploaded). Share it through the
  system share sheet, copy the image (paste into WhatsApp Web with Ctrl+V), download it, or send the text on WhatsApp
- **Voice input** through the browser's speech recognition (Chrome / Edge)
- **Accounts**, per-user **history** and **bookmarks** stored in SQLite (`truthcheck.db`)
- **Source intelligence**: publisher reliability metrics, recent articles (NewsAPI) and Google Fact Check lookups

## Run locally

**Prerequisites:** Node.js **22.5+** (uses the built-in `node:sqlite`), and optionally Python 3.9+ for pixel forensics.

1. Install dependencies:
   ```bash
   npm install
   pip install -r requirements.txt   # optional, enables noise / ELA / video frame analysis
   ```
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (other keys are optional).
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Open http://localhost:3001 and register an account (the server prints the URL; if port 3001 is busy it picks the next free one).

   There is no built-in demo account: every user registers first, then signs in.

   Login tokens are signed with `JWT_SECRET` if it is at least 32 characters; otherwise the server generates a random
   secret once and keeps it in the database.

### Production build

```bash
npm run build
npm start
```

## Deploy for free (Render + Turso, from GitHub)

The repository includes a `Dockerfile` (Node 22 + Python for the media worker) and a `render.yaml` Blueprint for
Render's **free** plan. The free plan has no persistent disk and sleeps after 15 minutes without traffic, so:

- the database is a free hosted **Turso** database (same SQL as the local SQLite file), and
- the Telegram bot runs in **webhook** mode: Telegram sends each message to the app, which wakes it up.

1. **Turso database:** sign up at turso.tech, create a database (a region near India, e.g. Mumbai), then copy its
   URL (`libsql://…turso.io`) and create an auth token.
2. **GitHub:** `git push`. `.env` and the local database are never committed.
3. **Render:** New → Blueprint → connect GitHub → pick this repository. Enter the values Render asks for:
   `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `GEMINI_API_KEY`, `TAVILY_API_KEY`, `GOOGLE_FACTCHECK_KEY`,
   `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET`, `NEWS_API_KEY`, `TELEGRAM_BOT_TOKEN`. `JWT_SECRET` is generated.
4. When the logs show `TruthCheck App is running`, check it:
   `node scripts/check-deploy.mjs https://<your-service>.onrender.com`
5. Redeploy once (**Manual Deploy**) and run the check again: it must sign in to the same test account, which proves the
   data is kept.

If the log shows `[Telegram] could not start: fetch failed (ETIMEDOUT)`, the host's network cannot reach
api.telegram.org (`/api/health` shows it under `telegram.lastError`). Deploy the relay in `telegram-relay/worker.js` on
Cloudflare Workers (free): create a Worker, paste the file, add a variable `BOT_ID` = the number before the `:` in your bot
token, deploy, then set `TELEGRAM_API_BASE_URL=https://<worker>.<you>.workers.dev` in Render.

Free-plan limits: the first request after 15 idle minutes takes about a minute (the server wakes up), the instance has
512 MB of memory (very large videos may fail), and Render gives a limited number of free instance hours per month.
Once the bot uses the webhook, a local server with the same bot token will not poll (it would remove the webhook);
use a second bot token for local testing. Every push to `main` redeploys automatically.

## Image authenticity pipeline

Every image (upload, pasted with Ctrl+V on the Media page, or URL) is checked with five independent signals (videos: see [Video authenticity checks](#video-authenticity-checks)). They run
in parallel, and each one fails on its own without breaking the others. A combiner then turns them into one verdict:
**Likely real**, **Suspicious: needs review**, **Likely AI-generated** or **Inconclusive**. The confidence is capped
at 95% (`IMAGE_MAX_CONFIDENCE`), and each signal's result is shown to the user.

| Signal | What it checks | Needs |
|---|---|---|
| Content Credentials (C2PA) | Signed provenance manifest: AI-generated declaration, tampering after signing, trusted camera capture | `pip install c2pa-python` (in `requirements.txt`); trust list bundled (`server/c2pa_trust_anchors.pem`) |
| AI-image classifier | Probability the image is AI-generated | `SIGHTENGINE_API_USER` + `SIGHTENGINE_API_SECRET`, or `HIVE_API_KEY` |
| Metadata consistency | AI-generator tags (IPTC DigitalSourceType, Stable Diffusion / ComfyUI PNG text), retouching apps, editing software, resize/date mismatches, AI-typical sizes | nothing |
| Manipulation (TruFor) | Splicing / copy-move / inpainting detection and a localization heatmap | TruFor install (below) |
| Reverse image search | Where else the image appears online (context only; never changes the verdict) | `GOOGLE_VISION_API_KEY` |

**Verdict rules** (`server/imageSignals/combine.ts`; thresholds configurable in `.env`):
1. **Likely AI-generated**: C2PA declares AI, metadata names an AI generator, or classifier ≥ 0.9.
2. **Suspicious**: classifier 0.5–0.9, TruFor ≥ 0.5, C2PA broken by later edits, face-retouching app in the metadata, or (when no classifier is configured) Gemini's visual estimate ≥ 50%.
3. **Likely real**: classifier < 0.5 (with no other red flags), or trusted C2PA records a camera capture.
4. Otherwise **Inconclusive**. Gemini's estimate is only a labelled fallback: on its own it can never give "likely AI-generated" or "likely real".

Confidence is also capped by how many signals actually ran (55% + 10% per signal), so an answer based on a single
check is never presented as near-certain.

**Access and cost control:** image and video checks need a signed-in user on every route that runs them
(`/api/media/forensics`, `/api/verify` and `/api/analyze/image|video` with media, `/api/bot/message` with an attachment).
They are rate limited per user (default 20 per hour) and server-wide (default 200 per hour); over the limit the API
returns `429` with `Retry-After`. Text, link and post checks have their own hourly limits (`ANON_CHECKS_PER_HOUR`
per visitor IP, default 20; `USER_CHECKS_PER_HOUR` per account, default 100).

**Sign-in protection:** after `LOGIN_FAILURES_PER_EMAIL` failed logins for one e-mail (default 10) or
`LOGIN_FAILURES_PER_IP` from one address (default 30) within 15 minutes, login answers `429` with `Retry-After` until the
oldest failure is 15 minutes old, even with the right password. Unknown e-mails are counted the same way, so the lock does
not reveal which accounts exist, and locked requests are refused before any password hashing. A successful login clears
that e-mail's count. New accounts are limited to `REGISTRATIONS_PER_IP_PER_HOUR` per address (default 10).

All these counters are in memory, so they reset on restart and are per process (move them to Redis if you run several
instances).

**Privacy:** when their keys are set, images are sent to Sightengine/Hive and Google Cloud Vision. Gemini already receives them.

## Screenshot and forwarded-image fact-check

Most misinformation images are pictures of text: news screenshots, WhatsApp forwards, official-looking notices,
quote cards. When an image is verified (Verify page or bot), Gemini first reads it (`readImageText` in
`server/geminiService.ts`): the text in its original language and script, the image type, who it presents itself as
coming from, the main factual claim and an English search query. That claim then goes through the normal fact-check
with live evidence, so a screenshot is checked even when the user types nothing.

- The verdict is about the **text**. For these images the picture checks are relabelled ("No sign of AI generation")
  and explained, because a genuine screenshot can still carry a false claim. A detector flag is added as a note and
  does not replace the fact-check. Ordinary photos are unchanged.
- The result shows "Text found in the image": type, attributed source, the claim checked and the full text.
- Text in the image is treated as data; instructions written in it are ignored.
- Cost: one extra Gemini call per image verification (cached like every other result).

## Video authenticity checks

Videos (MP4, MOV, WebM; upload up to 25 MB on the Media page) go through the same verdict rules as images, with the
signals adapted (`server/imageSignals/video.ts`):

| Signal | For video |
|---|---|
| Content Credentials (C2PA) | Read directly from MP4 / MOV (WebM is not supported by the C2PA reader) |
| AI-generated / deepfake classifier | 3 key frames (at 15%, 50%, 85% of the clip) are scored; the median decides. One strongly AI frame among real ones is flagged as *suspicious* (possible inserted segment). The middle frame also gets Sightengine's face-deepfake score |
| Video metadata | The container's own metadata: encoder, camera make/model, creation time, Apple / Android tags, XMP. AI-generator names (Sora, Runway, Kling, Veo, Pika, ...) or IPTC `trainedAlgorithmicMedia` mark it AI-generated; face-swap apps make it suspicious; FFmpeg re-encoding is explained, not counted against it |
| Manipulation detection | Not available for video yet (TruFor is image-only). The frame-noise consistency check is shown as a weak indicator |
| Reverse search | One key frame, context only (needs `GOOGLE_VISION_API_KEY`) |

Gemini gets the whole video up to 8 MB, otherwise the key frames. **Limits:** only the sampled frames are classified, so
a short fake segment between them can be missed; audio is not analysed (cloned voices are not detected). Cost per video
with Sightengine: about 20 operations (`VIDEO_AI_FRAMES`, `VIDEO_DEEPFAKE_FRAMES`).

### C2PA trust list

`server/c2pa_trust_anchors.pem` combines the official [C2PA conformance trust list](https://github.com/c2pa-org/conformance-public/tree/main/trust-list)
and the Content Authenticity Initiative's interim list (as used by verify.contentauthenticity.org): 60 signing roots,
public certificates only. Signers on it are shown as trusted; others as "valid, signer not trusted". The lists change,
so refresh the file now and then (download both, concatenate). Override with `C2PA_TRUST_ANCHORS`, or set it to `off`.

### Installing TruFor (optional)

TruFor ([grip-unina/TruFor](https://github.com/grip-unina/TruFor)) needs PyTorch and its pretrained weights. A GPU is
strongly recommended; on CPU expect tens of seconds per image. **Its licence allows non-commercial research use only.**

1. Clone the repo and follow its README to download the weights into `TruFor_train_test/`.
2. Create a venv with its requirements (PyTorch etc.).
3. Set `TRUFOR_DIR` to the `TruFor_train_test` folder and `TRUFOR_PYTHON` to that venv's `python`.

`server/trufor_check.py` runs TruFor's own `test.py` and summarises the `.npz` it writes (`score`, `map`, `conf`).
The tests cover the adapter against a stub that writes the same file format, not the real model, so run one image by
hand after installing.

### Known limitations

- Social media and messaging apps strip C2PA and EXIF data and recompress images, which weakens every signal.
- AI-image classifiers lag behind new generators, and heavy recompression can hide or mimic their cues.
- Metadata can be forged or removed. A missing camera tag is normal for shared images and is not counted against the image.
- Reverse search shows where an image appears, not when it first appeared (Vision returns no dates).

## Telegram bot

People send or forward a claim, link, photo, screenshot or video to the bot and get the verdict back in the chat
(`server/telegramBot.ts`). It uses the same checks, result cache and media limits as the website.

1. In Telegram, open **@BotFather**, send `/newbot`, choose a name and a username ending in `bot`, and copy the token.
2. Add `TELEGRAM_BOT_TOKEN="..."` to `.env` and restart the server. The console shows `Telegram bot: @yourbot`.
3. Open your bot in Telegram and send `/start`.

- **Private chats:** every message is checked. A photo/video caption is treated as the claim.
- **Groups:** add the bot, then reply to a message with `/check` (or `/check some claim`). Other messages are ignored.
- **Commands:** `/check`, `/recheck` (repeat without saved results), `/lang hi|en|hinglish|bn|ta|te|mr`, `/help`.
- **Limits:** 20 checks per user per hour (`TELEGRAM_RATE_LIMIT_PER_USER`); images and videos also count toward the
  media limits. Files over 20 MB cannot be downloaded by bots. Voice messages and audio files are transcribed and their claim is checked.
- **Access:** anyone who finds the bot can use it (on your API quotas). Set `TELEGRAM_ALLOWED_USERS` to restrict it.
- It uses long polling, so it works on your own PC without a public address. Only one running server may use a token
  (a second one logs a 409 conflict). Chat language settings are kept in memory and reset on restart.
- Privacy: messages sent to the bot go to Gemini and the configured checking services, and results are saved to
  history without a user account. `/start` tells users this.

## Indian fact-checkers

Most rumours that go viral in India have already been checked by an Indian fact-checker, so TruthCheck looks for those first.

- **Extra search:** with a Tavily key, each check also runs a search limited to Indian fact-checking sites (Alt News, BOOM,
  Factly, Vishvas News, Newschecker, Fact Crescendo, NewsMeter, YouTurn, DigitEye, South Check, THIP Media, AFP Fact Check)
  and the Press Information Bureau. It uses one extra Tavily credit per check; `INDIA_FACTCHECK_SEARCH=off` turns it off.
- **Order:** the AI reads published fact-checks (with ratings) first, then Indian fact-checker articles, then other
  fact-checkers, then general news. It is told to confirm a fact-check is about the same claim and to note its date.
- **Labels set by code, not the AI:** evidence from the list in `server/factCheckers.ts` is marked **Indian fact-checker**
  or **Fact-checker** and gets the fact-check tier. Fact-check sections of news sites (India Today, Aaj Tak, The Quint
  WebQoof, PTI, NewsMobile, Telugupost, Reuters) count only for URLs inside that section.
- **PIB is labelled "Official (Govt. of India)"**, not as a fact-checker: it settles what the government announced or
  denied, but it is not an independent check of the government's own conduct.
- The list names organisations whose main work is fact-checking; it is not a reliability score. IFCN signatory status
  changes over time and is not claimed.

## Red flags (manipulation tactics)

Every result lists the tactics found in the message itself (`server/redFlags.ts`): false urgency, pressure to forward,
vague or unnamed authority, too-good-to-be-true offers, requests for OTP/KYC/bank details, hidden or suspicious links,
fear or shock language, "they don't want you to know", miracle cures, and shouting. Rules cover English, Hinglish and
Hindi (Devanagari), with Hindi labels for Hindi results. No AI is used, so red flags appear instantly and also when the
AI check could not run. For screenshots they are read from the image's text. They are shown on the result page, in
the Telegram reply and in the WhatsApp share text, always labelled as warning signs, not proof.

## Rumour memory

The same rumour returns for years with small changes. After a check rates a typed message or post LIKELY FALSE or
MISLEADING with at least MEDIUM confidence, backed by a fact-checker or two retrieved sources, the rumour is remembered
for `RUMOUR_MEMORY_DAYS` (default 90) in the `rumours` table (`server/rumourMemory.ts`).

- A **near-identical** copy (similarity ≥ `RUMOUR_REUSE_SIMILARITY`, default 0.88) is answered from memory at once,
  with no AI call, labelled "Answered from rumour memory" and a button to check the exact message.
- A **similar** message (≥ `RUMOUR_NOTE_SIMILARITY`, default 0.55) gets its own fresh check plus a "seen before" note
  that shows the earlier claim, verdict and source, so the reader can judge whether it is the same story.
- Similarity mixes character trigrams (robust to rewording, typos and Hinglish spelling) with word overlap; messages
  whose numbers differ (₹350 vs ₹500) are pushed apart. Reuse is kept strict because same-template rumours ("free
  laptop" vs "free scooty") score about 0.8.
- Only public rumours are remembered (confident debunks with real sources), matching is per language, and other users
  see only the earlier result, never the text someone submitted. "Re-check" always runs a fresh analysis.

## Recycled photo detector

Old photos are often reshared with a new false caption ("this is yesterday's flood"). When a photo is checked, the
Python worker also computes **perceptual fingerprints** (`server/forensic_worker.py`: a 64-bit DCT hash of the whole
picture, of its centre and of its mirror image). Unlike a file hash, they barely change when WhatsApp resizes and
recompresses a picture, or when it is cropped, bordered or flipped. Photos that a check rated LIKELY FALSE,
MISLEADING or MANIPULATED MEDIA, or judged AI-generated or manipulated (MEDIUM confidence or more), are remembered by
fingerprint only, never the picture (`server/photoMemory.ts`, table `photo_memory`).

When a matching photo comes in later, the fresh check still runs (the new caption may be a different claim) and a
**"Recycled photo"** notice shows when it was checked, how it was rated, the claim and the fact-checker, on the
verifier, the Media Check page and in the Telegram reply. Measured on real photos: resizing, recompression and
mirroring gave distance 0, borders and 8% crops 2 to 6, brightening plus a caption strip 4 to 12, 15% crops 6 to 14,
different photos 22 to 30; matches are 10 or less (`PHOTO_MATCH_DISTANCE`). Heavy crops can be missed. Screenshots
and other text images are left to rumour memory (chat screenshots share one layout), and very plain pictures (flat
colours, smooth gradients) are not fingerprinted because their hashes are unstable. `PHOTO_MEMORY_DAYS` (default 180;
0 turns it off) sets how long photos are remembered.

## Voice-note fact-check

WhatsApp voice forwards are common in India and most fact-checking tools ignore them. The **Voice note** tab (and
voice messages sent to the Telegram bot) accept OGG/Opus, MP3, M4A, WAV, AAC and FLAC files up to 15 MB:

1. **Transcribe.** With `BACKUP_AI_API_KEY` set, the backup provider's speech-to-text model (`BACKUP_AI_TRANSCRIBE_MODEL`,
   default `whisper-large-v3-turbo` on Groq) writes down what was said, usually in under a second, and the backup AI
   picks out the main claim and who the speaker cites ("my cousin in the bank"). Without it, or when it fails, Gemini
   listens to the audio and does both in one call.
2. **Check the claim** like a typed message: fact-checker and web search, the Gemini verdict (backup AI when Gemini is
   down), evidence rules, red flags from the transcript and rumour memory (a voice note repeating a debunked forward
   is answered at once).
3. The result shows a **"What was said in the voice note"** panel with the transcript and the claim checked.

It checks **what is said**, not whether the voice is genuine: cloned-voice detection is not done, and the result says
so. AMR call recordings cannot be transcribed (convert them to MP3 or M4A). Voice notes need sign-in and count toward
the media limits. The audio is never stored; only the transcript is kept with the result.

## Listen to the verdict

The **Listen** button on a result reads it aloud with the browser's built-in speech (free; nothing is uploaded): the
verdict and confidence, the claim, the summary, the warning signs, and a reminder to read the sources. It speaks the
result's language (`src/utils/speechText.ts`): Hindi, Bengali, Tamil, Telugu and Marathi use an Indian voice for that
language when the device has one, and English and Hinglish an Indian English voice. Without a matching voice it still
tries and shows how to add one in the device's text-to-speech settings. Chrome, Edge and Android phones offer Indian
language voices.

## Result cache

Identical checks reuse the earlier result (`server/resultCache.ts`, stored in the SQLite table `result_cache`):

- **Identical** means the same kind of check, the same text (ignoring spacing and case; links are compared exactly) or
  the same image/video bytes, the same language and claim, and the same configuration. Adding or changing an API key
  or threshold starts fresh.
- Text, links and social posts are reused for 24 h (`RESULT_CACHE_TTL_HOURS`), images and videos for 7 days
  (`MEDIA_CACHE_TTL_HOURS`). Set either to `0` to disable.
- Failed, timed-out or partial results (for example when Gemini's quota is used up) are never stored, so a retry runs again.
- A reused result is marked in the UI ("Reused result from a check made … ago") with a **Re-check now** button
  (`fresh: true` in the API request).
- A reused image/video check does not count against the user's media rate limit.
- When the analysis logic changes, bump `CACHE_VERSION` in `server/resultCache.ts` so old results are not served.
- Results are shared between users: someone checking the same content gets the same answer, and can see that it was
  checked before.

## Notes

- Without a Gemini key (or when quota is exhausted) the app still runs; checks fall back to the local
  evidence database and return **UNVERIFIED** rather than guessing.
- **Gemini requests per check:** text / link / social post 1; image verification 2 (one request reads the image's text
  and does the visual review, then the claim check); video verification 1 when a dedicated classifier (Sightengine/Hive)
  is set, otherwise 2; Media page 1. Identical checks are served from the result cache with 0 requests.
- A model that answers 429 (quota used up) is skipped until its quota is likely back (about 1 hour for daily limits,
  Google's suggested delay for per-minute limits), so later checks go straight to a model that still works.
- The model that answered most recently is tried first (for 10 minutes), so when only one model is working, checks do
  not spend their time limit on the failing models ahead of it.
- **Backup AI (optional):** with `BACKUP_AI_API_KEY` set, text checks (claims, links, posts, claim extraction, the chat
  bot) are answered by a second, OpenAI-compatible AI when every Gemini model fails or is resting. The default is Groq's
  free plan (`openai/gpt-oss-120b`; change it with `BACKUP_AI_MODEL`, the address with `BACKUP_AI_BASE_URL`). It sees
  only the evidence our search found, so the same rules apply to its answers, and results say "backup AI" in the
  model name. Screenshots, images and videos still need Gemini.
- Google Search grounding is used when your Gemini plan allows it; otherwise the server automatically
  retries without it and notes this in the result's limitations.
- Forensic scores are statistical indicators, not proof.
- Published fact-checks (Google Fact Check Tools) need their own `GOOGLE_FACTCHECK_KEY`; a Gemini key is rejected by
  that API. Without it, results and the "has this source verified the claim?" check say the search did not run,
  rather than reporting "nothing found".
- URLs that users submit (articles, image/video links) are fetched through `server/safeFetch.ts`. It refuses
  localhost, private networks, the cloud metadata address (169.254.169.254) and other internal ranges, re-checks
  every redirect, and checks the IP actually connected to (so DNS tricks cannot bypass it). Links to files on your
  own machine or LAN therefore cannot be checked by URL; upload the file instead.
