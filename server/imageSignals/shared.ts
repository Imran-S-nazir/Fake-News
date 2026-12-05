import { ImageSignalId, ImageSignalResult } from '../../src/types';

export const SIGNAL_LABELS: Record<ImageSignalId, string> = {
  c2pa: 'Content Credentials (C2PA)',
  ai_classifier: 'AI-generated image classifier',
  metadata: 'EXIF / metadata consistency',
  manipulation: 'Manipulation detection (TruFor)',
  reverse_search: 'Reverse image search',
};

export function signal(id: ImageSignalId, fields: Omit<ImageSignalResult, 'id' | 'label'>): ImageSignalResult {
  return { id, label: SIGNAL_LABELS[id], ...fields };
}

export function unavailable(id: ImageSignalId, summary: string, engine?: string): ImageSignalResult {
  return signal(id, { status: 'unavailable', finding: 'neutral', strength: 'weak', summary, engine });
}

export function failed(id: ImageSignalId, summary: string, engine?: string): ImageSignalResult {
  return signal(id, { status: 'error', finding: 'neutral', strength: 'weak', summary, engine });
}

/** Runs one signal with a time limit and timing; any throw or timeout becomes an `error` result. */
export async function runSignal(
  id: ImageSignalId,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<ImageSignalResult>
): Promise<ImageSignalResult> {
  const started = Date.now();
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<ImageSignalResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(failed(id, `Timed out after ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
    });
    const result = await Promise.race([fn(controller.signal), timeout]);
    return { ...result, durationMs: Date.now() - started };
  } catch (err: any) {
    console.warn(`[ImageSignal:${id}]`, err?.message || err);
    return { ...failed(id, `Check failed: ${String(err?.message || err).slice(0, 200)}`), durationMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Builds a multipart body with the image as a file part (fetch's FormData + Blob, Node 18+). */
export function imageBlob(buffer: Buffer, mimeType: string): Blob {
  return new Blob([new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)], { type: mimeType });
}

export function extensionFor(mimeType: string): string {
  return ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[mimeType] || 'bin';
}
