import { ImageSignalResult } from '../../src/types';
import { signal, failed } from './shared';

const ENGINE = 'Google Cloud Vision (web detection)';
// Vision accepts up to 10 MB per JSON request; base64 adds a third
const MAX_INLINE_BYTES = 7 * 1024 * 1024;

export interface ReverseMatchPage {
  url: string;
  title?: string;
  exact: boolean;
}

/** Links the user can open to search by hand (only possible when the image has a public URL). */
export function manualSearchLinks(sourceUrl?: string): Array<{ name: string; url: string }> {
  if (!sourceUrl || !/^https?:\/\//i.test(sourceUrl)) {
    return [
      { name: 'Google Lens (upload)', url: 'https://lens.google.com/' },
      { name: 'TinEye (upload)', url: 'https://tineye.com/' },
    ];
  }
  const u = encodeURIComponent(sourceUrl);
  return [
    { name: 'Google Lens', url: `https://lens.google.com/uploadbyurl?url=${u}` },
    { name: 'TinEye', url: `https://tineye.com/search?url=${u}` },
    { name: 'Yandex', url: `https://yandex.com/images/search?rpt=imageview&url=${u}` },
  ];
}

const stripTags = (s?: string) => s?.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();

/** Parses a Vision `webDetection` block. Exported for tests. */
export function parseWebDetection(web: any): {
  pages: ReverseMatchPage[];
  exactImageCount: number;
  partialImageCount: number;
  bestGuess?: string;
  entities: string[];
} {
  const pages: ReverseMatchPage[] = (web?.pagesWithMatchingImages || []).slice(0, 15).map((p: any) => ({
    url: p.url,
    title: stripTags(p.pageTitle),
    exact: Array.isArray(p.fullMatchingImages) && p.fullMatchingImages.length > 0,
  }));
  return {
    pages: pages.filter((p) => /^https?:\/\//i.test(p.url)),
    exactImageCount: (web?.fullMatchingImages || []).length,
    partialImageCount: (web?.partialMatchingImages || []).length,
    bestGuess: web?.bestGuessLabels?.[0]?.label,
    entities: (web?.webEntities || [])
      .filter((e: any) => e.description)
      .slice(0, 6)
      .map((e: any) => e.description),
  };
}

export async function reverseImageSearch(buffer: Buffer, sourceUrl: string | undefined, abort: AbortSignal): Promise<ImageSignalResult> {
  const links = manualSearchLinks(sourceUrl);
  const key = process.env.GOOGLE_VISION_API_KEY?.trim();
  if (!key) {
    return signal('reverse_search', {
      status: 'unavailable',
      finding: 'context',
      strength: 'weak',
      engine: ENGINE,
      summary: 'Automatic reverse image search is not configured (set GOOGLE_VISION_API_KEY). You can search by hand with the links below.',
      details: { manualLinks: links },
    });
  }

  let image: Record<string, any>;
  if (buffer.length <= MAX_INLINE_BYTES) image = { content: buffer.toString('base64') };
  else if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) image = { source: { imageUri: sourceUrl } };
  else {
    return signal('reverse_search', {
      status: 'skipped', finding: 'context', strength: 'weak', engine: ENGINE,
      summary: 'Image is too large for automatic reverse search (over 7 MB). Use the manual links instead.',
      details: { manualLinks: links },
    });
  }

  const res = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ image, features: [{ type: 'WEB_DETECTION', maxResults: 20 }] }] }),
    signal: abort,
  });
  const json: any = await res.json().catch(() => null);
  const apiError = json?.error?.message || json?.responses?.[0]?.error?.message;
  if (!res.ok || apiError) return failed('reverse_search', `Google Vision: ${apiError || `HTTP ${res.status}`}`, ENGINE);

  const parsed = parseWebDetection(json?.responses?.[0]?.webDetection);
  const exactPages = parsed.pages.filter((p) => p.exact).length;
  const summary = parsed.pages.length
    ? `Found on ${parsed.pages.length} web page(s)${exactPages ? `, ${exactPages} with an exact copy` : ''}. Check the earliest source and whether its context matches the claim: real photos reused out of context are a common kind of misinformation.`
    : parsed.partialImageCount
    ? `No pages with this exact image, but ${parsed.partialImageCount} partially matching image(s) (crops or edits of it may exist).`
    : 'No earlier copies found online. That does not prove the image is new or original.';
  return signal('reverse_search', {
    status: 'ran',
    finding: 'context',
    strength: 'weak',
    engine: ENGINE,
    summary,
    details: { ...parsed, manualLinks: links },
  });
}
