/**
 * Backup AI for text-only requests, used when every Gemini model is out of quota, overloaded or too slow.
 *
 * Talks to any OpenAI-compatible chat API. Default: Groq (free plan, no card), https://console.groq.com.
 *   BACKUP_AI_API_KEY   the provider's key (required to enable the backup)
 *   BACKUP_AI_BASE_URL  default https://api.groq.com/openai/v1
 *   BACKUP_AI_MODEL     default openai/gpt-oss-120b (providers retire models; change this when one is removed)
 *   BACKUP_AI_TIMEOUT_MS default 25000
 *
 * It cannot see images or video, and it has no web search of its own: it judges only from the evidence our search
 * providers put in the prompt, so the usual evidence rules (unretrieved links removed, LOW confidence without
 * sources) apply to its answers exactly as to Gemini's.
 */
const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';

let pausedUntil = 0;

export function backupAiConfigured(): boolean {
  return !!process.env.BACKUP_AI_API_KEY?.trim();
}

export function backupAiModel(): string {
  return process.env.BACKUP_AI_MODEL?.trim() || DEFAULT_MODEL;
}

function timeoutMs(): number {
  const v = Number(process.env.BACKUP_AI_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 25_000;
}

/** Test hook. */
export function resetBackupAi() {
  pausedUntil = 0;
}

export type BackupTransport = (url: string, init: { headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<{ status: number; text: string; retryAfter?: string }>;

const defaultTransport: BackupTransport = async (url, init) => {
  const res = await fetch(url, { method: 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(init.timeoutMs) });
  return { status: res.status, text: await res.text(), retryAfter: res.headers.get('retry-after') || undefined };
};
let transport: BackupTransport = defaultTransport;
/** Test hook: replace the HTTP call (null restores the real one). */
export function setBackupTransportForTesting(fn: BackupTransport | null) {
  transport = fn || defaultTransport;
}
function parseJson(text: string): any {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Asks the backup model for JSON matching `schema` (Gemini schema notation). Returns null when the backup is not
 * configured, paused after a rate limit, given media, or fails. Never throws.
 */
export async function backupGenerateJson(parts: any[], schema: any): Promise<{ data: any; model: string } | null> {
  if (!backupAiConfigured()) return null;
  if (Date.now() < pausedUntil) return null;
  // Text only: anything with inline image/video data needs Gemini
  if (!Array.isArray(parts) || parts.some((p) => p && typeof p === 'object' && 'inlineData' in p)) return null;
  const prompt = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
  if (!prompt) return null;

  // JSON mode returns an object, so array schemas are wrapped as {"items": [...]}
  const isArray = String(schema?.type || '').toUpperCase() === 'ARRAY';
  const shape = isArray ? { type: 'OBJECT', properties: { items: schema }, required: ['items'] } : schema;
  const model = backupAiModel();
  const base = (process.env.BACKUP_AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const started = Date.now();
  try {
    const res = await transport(`${base}/chat/completions`, {
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BACKUP_AI_API_KEY!.trim()}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You answer with one JSON object only, no prose. It must match this JSON schema (Gemini notation: types are written in capitals, "enum" lists the only allowed values, "required" fields must be present):\n' +
              JSON.stringify(shape),
          },
          { role: 'user', content: prompt },
        ],
      }),
      timeoutMs: timeoutMs(),
    });
    if (res.status === 429) {
      const wait = Number(res.retryAfter);
      const ms = Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 60 * 60_000) : 60_000;
      pausedUntil = Date.now() + ms;
      console.warn(`[AI backup] ${model} rate limited (429); paused ${Math.ceil(ms / 1000)} s.`);
      return null;
    }
    if (res.status < 200 || res.status >= 300) {
      console.warn(`[AI backup] ${model} failed (HTTP ${res.status}): ${res.text.slice(0, 200)}`);
      return null;
    }
    const body = parseJson(res.text);
    const content = body?.choices?.[0]?.message?.content;
    const data = typeof content === 'string' ? parseJson(content) : null;
    const out = isArray ? data?.items : data;
    if (!out || (isArray && !Array.isArray(out))) {
      console.warn(`[AI backup] ${model} returned output that is not the requested JSON.`);
      return null;
    }
    console.log(`[AI backup] ${model} answered in ${Date.now() - started} ms.`);
    return { data: out, model };
  } catch (err: any) {
    console.warn(`[AI backup] ${model} request failed after ${Date.now() - started} ms: ${err?.name === 'TimeoutError' ? 'timed out' : err?.message || err}`);
    return null;
  }
}

// ---------- speech to text (voice notes) ----------

/** Whisper model on the backup provider (BACKUP_AI_TRANSCRIBE_MODEL, default whisper-large-v3-turbo; "off" disables). */
export function backupTranscribeModel(): string | null {
  const v = process.env.BACKUP_AI_TRANSCRIBE_MODEL?.trim();
  if (v && /^(0|false|off|no)$/i.test(v)) return null;
  return v || 'whisper-large-v3-turbo';
}

const AUDIO_EXT: Record<string, string> = {
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/webm': 'webm',
};

export type TranscribeTransport = (url: string, init: { headers: Record<string, string>; form: FormData; timeoutMs: number }) => Promise<{ status: number; text: string; retryAfter?: string }>;
const defaultTranscribeTransport: TranscribeTransport = async (url, init) => {
  const res = await fetch(url, { method: 'POST', headers: init.headers, body: init.form, signal: AbortSignal.timeout(init.timeoutMs) });
  return { status: res.status, text: await res.text(), retryAfter: res.headers.get('retry-after') || undefined };
};
let transcribeTransport: TranscribeTransport = defaultTranscribeTransport;
/** Test hook: replace the transcription HTTP call (null restores the real one). */
export function setTranscribeTransportForTesting(fn: TranscribeTransport | null) {
  transcribeTransport = fn || defaultTranscribeTransport;
}

/**
 * Writes down what is said in an audio file with the backup provider's Whisper model (OpenAI-compatible
 * /audio/transcriptions). Used when Gemini cannot listen. Returns null when not configured, paused, unsupported or
 * failed. Never throws.
 */
export async function backupTranscribe(
  audio: { buffer: Buffer; mimeType: string }
): Promise<{ text: string; language?: string; durationSeconds?: number; model: string } | null> {
  const model = backupTranscribeModel();
  const ext = AUDIO_EXT[(audio.mimeType || '').toLowerCase()];
  if (!backupAiConfigured() || !model || !ext || Date.now() < pausedUntil) return null;
  if (audio.buffer.length > 25 * 1024 * 1024) return null;
  const base = (process.env.BACKUP_AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio.buffer)], { type: audio.mimeType }), `voice-note.${ext}`);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  const started = Date.now();
  try {
    const res = await transcribeTransport(`${base}/audio/transcriptions`, {
      headers: { authorization: `Bearer ${process.env.BACKUP_AI_API_KEY!.trim()}` },
      form,
      timeoutMs: timeoutMs(),
    });
    if (res.status === 429) {
      const wait = Number(res.retryAfter);
      const ms = Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 60 * 60_000) : 60_000;
      pausedUntil = Date.now() + ms;
      console.warn(`[AI backup] ${model} rate limited (429); paused ${Math.ceil(ms / 1000)} s.`);
      return null;
    }
    if (res.status < 200 || res.status >= 300) {
      console.warn(`[AI backup] ${model} transcription failed (HTTP ${res.status}): ${res.text.slice(0, 200)}`);
      return null;
    }
    const body = parseJson(res.text);
    const text = typeof body?.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    const duration = Number(body?.duration);
    console.log(`[AI backup] ${model} transcribed ${Math.round(duration) || '?'} s of audio in ${Date.now() - started} ms.`);
    return {
      text,
      language: typeof body?.language === 'string' ? body.language : undefined,
      ...(Number.isFinite(duration) && duration > 0 ? { durationSeconds: Math.round(duration) } : {}),
      model,
    };
  } catch (err: any) {
    console.warn(`[AI backup] ${model} transcription failed after ${Date.now() - started} ms: ${err?.name === 'TimeoutError' ? 'timed out' : err?.message || err}`);
    return null;
  }
}
