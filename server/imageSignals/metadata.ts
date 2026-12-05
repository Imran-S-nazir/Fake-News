import zlib from 'zlib';
import { ImageSignalResult } from '../../src/types';
import { ExifSummary, readJpegExif } from '../mediaUtils';
import { signal } from './shared';

export interface MetadataFlag {
  code: string;
  severity: 'info' | 'weak' | 'moderate' | 'strong';
  message: string;
}

/** Pixel dimensions from the file header (JPEG SOF, PNG IHDR, WebP VP8/VP8L/VP8X). */
export function readImageDimensions(buf: Buffer): { width: number; height: number } | null {
  try {
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let o = 2;
      while (o + 9 < buf.length) {
        if (buf[o] !== 0xff) return null;
        const marker = buf[o + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
        const size = buf.readUInt16BE(o + 2);
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) return { height: buf.readUInt16BE(o + 5), width: buf.readUInt16BE(o + 7) };
        if (marker === 0xda) return null;
        o += 2 + size;
      }
      return null;
    }
    if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') {
        const [b0, b1, b2, b3] = [buf[21], buf[22], buf[23], buf[24]];
        return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
      }
      if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
  } catch {
    /* truncated header */
  }
  return null;
}

/**
 * Text of the metadata containers only (JPEG APPn/COM segments, PNG text chunks, WebP EXIF/XMP chunks),
 * never the compressed pixel data, so short markers cannot match by chance.
 */
export function extractMetadataText(buf: Buffer): { text: string; pngText: Record<string, string> } {
  const parts: string[] = [];
  const pngText: Record<string, string> = {};
  try {
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let o = 2;
      while (o + 4 <= buf.length && buf[o] === 0xff) {
        const marker = buf[o + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const size = buf.readUInt16BE(o + 2);
        // APP11 (0xEB) holds the C2PA/JUMBF manifest: that is the C2PA signal's job (with signature checks), so skip it here
        if (((marker >= 0xe0 && marker <= 0xef) && marker !== 0xeb) || marker === 0xfe) parts.push(buf.toString('latin1', o + 4, Math.min(o + 2 + size, buf.length)));
        o += 2 + size;
      }
    } else if (buf.length >= 8 && buf.toString('ascii', 1, 4) === 'PNG') {
      let o = 8;
      while (o + 12 <= buf.length) {
        const len = buf.readUInt32BE(o);
        const type = buf.toString('ascii', o + 4, o + 8);
        const data = buf.subarray(o + 8, Math.min(o + 8 + len, buf.length));
        if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
          const nul = data.indexOf(0);
          const key = data.toString('latin1', 0, nul);
          let value = '';
          if (type === 'tEXt') value = data.toString('latin1', nul + 1);
          else if (type === 'zTXt') value = zlib.inflateSync(data.subarray(nul + 2)).toString('latin1');
          else {
            const compressed = data[nul + 1] === 1;
            let p = nul + 3;
            p = data.indexOf(0, p) + 1; // language tag
            p = data.indexOf(0, p) + 1; // translated keyword
            const raw = data.subarray(p);
            value = (compressed ? zlib.inflateSync(raw) : raw).toString('utf8');
          }
          pngText[key] = value;
          parts.push(`${key}=${value}`);
        } else if (type === 'eXIf') {
          parts.push(data.toString('latin1'));
        } else if (type === 'IEND') break;
        o += 12 + len;
      }
    } else if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      let o = 12;
      while (o + 8 <= buf.length) {
        const type = buf.toString('ascii', o, o + 4);
        const len = buf.readUInt32LE(o + 4);
        if (type === 'EXIF' || type === 'XMP ') parts.push(buf.toString('latin1', o + 8, Math.min(o + 8 + len, buf.length)));
        o += 8 + len + (len % 2);
      }
    }
  } catch {
    /* malformed container: use what was collected */
  }
  return { text: parts.join('\n'), pngText };
}

// Matched only against software/tool fields, never captions (news captions often name these companies)
const AI_GENERATOR = /midjourney|dall[\s·.-]?e|stable[\s_-]?diffusion|novelai|firefly|google imagen|leonardo\.ai|ideogram|\bFLUX\.1\b|made with google ai|nano banana|chatgpt|openai/i;
const IPTC_AI_SOURCE = /trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|(?<![a-z])algorithmicMedia/;
const FACE_RETOUCH_APPS = /facetune|faceapp|meitu|remini|lensa|beautyplus|youcam/i;
const EDITING_SOFTWARE = /photoshop|gimp|lightroom|affinity|canva|picsart|snapseed|pixlr|photopea|capture one|luminar/i;

/** Values of the metadata fields that name the creating software (XMP attribute or element form). */
export function toolFields(text: string, pngText: Record<string, string>, exif: ExifSummary): string[] {
  const out = [exif.softwareUsed, pngText.Software, pngText.Source].filter(Boolean) as string[];
  const re = /(?:xmp:CreatorTool|stEvt:softwareAgent|photoshop:Credit)\s*(?:=\s*"([^"]*)"|>\s*(?:<rdf:Seq>\s*<rdf:li>)?([^<]*)<)/gi;
  for (const m of text.matchAll(re)) {
    const v = (m[1] ?? m[2] ?? '').trim();
    if (v) out.push(v);
  }
  return out;
}

/** Common native output sizes of popular image generators. */
const AI_TYPICAL_SIZES = new Set(
  [
    [512, 512], [768, 768], [1024, 1024], [1536, 1536], [2048, 2048],
    [1024, 1536], [1024, 1792], [896, 1152], [832, 1216], [768, 1344], [640, 1536], [1080, 1920],
  ].flatMap(([a, b]) => [`${a}x${b}`, `${b}x${a}`])
);
// 1080x1920 is also a phone-screen size; only counted when there is no camera metadata (see below)

function parseExifDate(s?: string): number | null {
  const m = s?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

export function analyzeMetadata(buffer: Buffer, mimeType: string, exifIn?: ExifSummary): { flags: MetadataFlag[]; dims: { width: number; height: number } | null; exif: ExifSummary } {
  const flags: MetadataFlag[] = [];
  const exif = exifIn || (mimeType === 'image/jpeg' ? readJpegExif(buffer) : { hasExif: false });
  const dims = readImageDimensions(buffer);
  const { text, pngText } = extractMetadataText(buffer);
  const hasCamera = !!(exif.cameraMake || exif.cameraModel);

  // Strong: generator fingerprints written by the AI tool itself
  const iptc = text.match(IPTC_AI_SOURCE);
  if (iptc) flags.push({ code: 'iptc_ai_source', severity: 'strong', message: `Metadata declares an AI source (IPTC DigitalSourceType "${iptc[0]}").` });
  if (pngText.parameters && /Steps:\s*\d+/.test(pngText.parameters)) {
    flags.push({ code: 'sd_parameters', severity: 'strong', message: 'PNG contains Stable Diffusion generation parameters (prompt, steps, sampler).' });
  }
  if ((pngText.prompt || pngText.workflow) && /class_type/.test(`${pngText.prompt || ''}${pngText.workflow || ''}`)) {
    flags.push({ code: 'comfyui_workflow', severity: 'strong', message: 'PNG contains a ComfyUI generation workflow.' });
  }
  if (pngText.invokeai_metadata || pngText['sd-metadata'] || pngText.Dream) {
    flags.push({ code: 'invokeai_metadata', severity: 'strong', message: 'PNG contains InvokeAI generation metadata.' });
  }
  const tools = toolFields(text, pngText, exif);
  const generator = tools.join('\n').match(AI_GENERATOR);
  if (generator && !flags.some((f) => f.severity === 'strong')) {
    flags.push({ code: 'ai_generator_name', severity: 'strong', message: `Metadata names an AI image generator ("${generator[0]}").` });
  }

  // Moderate: face / beauty retouching apps
  const face = tools.join('\n').match(FACE_RETOUCH_APPS);
  if (face) flags.push({ code: 'face_retouch_app', severity: 'moderate', message: `Edited with a face/beauty retouching app ("${face[0]}").` });

  // Weak: ordinary editing, resizing, date gaps, AI-typical sizes
  const editor = tools.find((t) => EDITING_SOFTWARE.test(t));
  if (editor) {
    flags.push({ code: 'editing_software', severity: 'weak', message: `Processed with editing software (${editor.slice(0, 80)}). Common for professional photos; not a sign of fakery on its own.` });
  }
  if (dims && exif.exifWidth && exif.exifHeight) {
    const same = (exif.exifWidth === dims.width && exif.exifHeight === dims.height) || (exif.exifWidth === dims.height && exif.exifHeight === dims.width);
    if (!same) {
      flags.push({ code: 'dimension_mismatch', severity: 'weak', message: `Camera recorded ${exif.exifWidth}×${exif.exifHeight} px but the image is ${dims.width}×${dims.height} px: resized or cropped after capture.` });
    }
  }
  const taken = parseExifDate(exif.dateTimeOriginal);
  const modified = parseExifDate(exif.modifyDate);
  if (taken && modified && Math.abs(modified - taken) > 60_000) {
    flags.push({ code: 'modified_after_capture', severity: 'weak', message: `Modified after capture (taken ${exif.dateTimeOriginal}, modified ${exif.modifyDate}).` });
  }
  if (taken && taken > Date.now() + 86_400_000) {
    flags.push({ code: 'future_date', severity: 'weak', message: `Capture date ${exif.dateTimeOriginal} is in the future (wrong camera clock or edited metadata).` });
  }
  if (dims && !hasCamera && AI_TYPICAL_SIZES.has(`${dims.width}x${dims.height}`)) {
    flags.push({ code: 'ai_typical_size', severity: 'weak', message: `${dims.width}×${dims.height} px is a common AI-generator output size, and there is no camera metadata.` });
  }
  if (!hasCamera) {
    flags.push({ code: 'no_camera_metadata', severity: 'info', message: 'No camera make/model. Normal for images saved from social media or messaging apps, which strip metadata.' });
  }
  return { flags, dims, exif };
}

export function checkMetadata(buffer: Buffer, mimeType: string, exif?: ExifSummary): ImageSignalResult {
  const { flags, dims, exif: e } = analyzeMetadata(buffer, mimeType, exif);
  const strong = flags.filter((f) => f.severity === 'strong');
  const moderate = flags.filter((f) => f.severity === 'moderate');
  const weak = flags.filter((f) => f.severity === 'weak');
  const details = {
    flags,
    resolution: dims ? `${dims.width} x ${dims.height} px` : undefined,
    cameraMake: e.cameraMake,
    cameraModel: e.cameraModel,
    software: e.softwareUsed,
  };
  const engine = 'TruthCheck metadata parser';
  if (strong.length) {
    return signal('metadata', { status: 'ran', finding: 'ai_generated', strength: 'strong', engine, summary: strong[0].message, details });
  }
  if (moderate.length) {
    return signal('metadata', { status: 'ran', finding: 'suspicious', strength: 'moderate', engine, summary: moderate.map((f) => f.message).join(' '), details });
  }
  if (weak.length) {
    return signal('metadata', {
      status: 'ran', finding: 'neutral', strength: 'weak', engine,
      summary: `${weak.length} minor note(s): ${weak.map((f) => f.message).join(' ')}`, details,
    });
  }
  const camera = [e.cameraMake, e.cameraModel].filter(Boolean).join(' ');
  return signal('metadata', {
    status: 'ran',
    finding: camera ? 'supports_real' : 'neutral',
    strength: 'weak',
    engine,
    summary: camera
      ? `Consistent camera metadata (${camera}). Metadata can be copied or forged, so this is weak evidence.`
      : 'No metadata issues found, but there is no camera metadata to check either.',
    details,
  });
}
