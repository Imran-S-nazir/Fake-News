import { ImageSignalResult } from '../../src/types';
import { MetadataFlag } from './metadata';
import { signal } from './shared';

/**
 * Reads the metadata a video container carries, without ffmpeg:
 *  - MP4 / MOV (ISO BMFF): mvhd creation time, udta text atoms (©too encoder, ©swr, ©mak, ©mod, ©xyz),
 *    iTunes-style ilst items, QuickTime "mdta" keys (com.apple.quicktime.make / model / software / creationdate,
 *    com.android.*), and track handler names.
 *  - WebM / Matroska: MuxingApp, WritingApp, DateUTC and simple tags (ENCODER, CREATION_TIME).
 *  - Embedded XMP in either: CreatorTool, softwareAgent and IPTC DigitalSourceType.
 * Every value is a claim written by whatever tool produced the file; it can be removed or forged.
 */

export interface VideoMetadata {
  container: 'mp4' | 'webm' | 'unknown';
  brand?: string;
  encoder?: string;
  software?: string;
  cameraMake?: string;
  cameraModel?: string;
  creationTime?: string;
  location?: string;
  handlers: string[];
  /** Tool / generator strings (encoder, software, WritingApp, XMP CreatorTool / softwareAgent). */
  tools: string[];
  digitalSourceTypes: string[];
  /** Every key/value found, for display and debugging. */
  raw: Record<string, string>;
}

const MAX_BOXES = 5000;
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'udta', 'edts', 'dinf', 'stbl', 'ilst', 'meta']);

function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function isPrintable(s: string): boolean {
  return s.length > 0 && /^[\x20-\x7e -￿]+$/.test(s);
}

function decodeUtf8(buf: Buffer): string {
  return cleanText(buf.toString('utf8'));
}

/** 1904-based MP4 time → ISO string (undefined for 0 / out of range). */
function mp4Time(seconds: number): string | undefined {
  if (!seconds) return undefined;
  const ms = (seconds - 2082844800) * 1000;
  if (ms < Date.UTC(1990, 0, 1) || ms > Date.now() + 366 * 86400_000) return undefined;
  return new Date(ms).toISOString();
}

const UDTA_KEYS: Record<string, string> = {
  '©too': 'encoder',
  '©swr': 'software',
  '©enc': 'encodedBy',
  '©mak': 'make',
  '©mod': 'model',
  '©day': 'date',
  '©xyz': 'location',
  '©nam': 'title',
  '©cmt': 'comment',
  '©des': 'description',
};

function parseMp4(buf: Buffer, md: VideoMetadata) {
  let boxes = 0;
  const keyNames: string[] = []; // QuickTime mdta keys, 1-based in ilst

  /** Value of a text atom: iTunes "data" child, or QuickTime udta string (2-byte length + 2-byte language). */
  const atomText = (start: number, end: number): string | undefined => {
    if (end - start >= 16 && buf.toString('latin1', start + 4, start + 8) === 'data') {
      const size = buf.readUInt32BE(start);
      const dataEnd = Math.min(end, start + size);
      const typeCode = buf.readUInt32BE(start + 8) & 0xffffff;
      const body = buf.subarray(start + 16, dataEnd);
      if (typeCode === 1 || typeCode === 0) return decodeUtf8(body);
      return undefined;
    }
    if (end - start >= 4) {
      const len = buf.readUInt16BE(start);
      if (len > 0 && start + 4 + len <= end) {
        const t = decodeUtf8(buf.subarray(start + 4, start + 4 + len));
        if (isPrintable(t)) return t;
      }
      const t = decodeUtf8(buf.subarray(start, end));
      return isPrintable(t) ? t : undefined;
    }
    return undefined;
  };

  const walk = (start: number, end: number, parent: string) => {
    let o = start;
    while (o + 8 <= end && boxes++ < MAX_BOXES) {
      let size = buf.readUInt32BE(o);
      const type = buf.toString('latin1', o + 4, o + 8);
      let header = 8;
      if (size === 1) {
        if (o + 16 > end) return;
        size = Number(buf.readBigUInt64BE(o + 8));
        header = 16;
      } else if (size === 0) {
        size = end - o;
      }
      if (size < header || o + size > end) return;
      const bodyStart = o + header;
      const boxEnd = o + size;

      if (type === 'ftyp' && size >= 12) md.brand = buf.toString('latin1', bodyStart, bodyStart + 4).trim();
      else if (type === 'mvhd' && size >= header + 12) {
        const v = buf[bodyStart];
        const created = v === 1 ? Number(buf.readBigUInt64BE(bodyStart + 4)) : buf.readUInt32BE(bodyStart + 4);
        md.creationTime = md.creationTime || mp4Time(created);
      } else if (type === 'hdlr' && size >= header + 24) {
        const name = decodeUtf8(buf.subarray(bodyStart + 24, boxEnd)).replace(/^[^\x20-\x7e]+/, '');
        if (name && isPrintable(name) && !md.handlers.includes(name)) md.handlers.push(name);
      } else if (type === 'keys' && size >= header + 8) {
        const count = buf.readUInt32BE(bodyStart + 4);
        let k = bodyStart + 8;
        for (let i = 0; i < count && k + 8 <= boxEnd; i++) {
          const ks = buf.readUInt32BE(k);
          if (ks < 8 || k + ks > boxEnd) break;
          keyNames.push(buf.toString('latin1', k + 8, k + ks));
          k += ks;
        }
      } else if (type === 'uuid' && size >= header + 16) {
        // XMP in a uuid box is picked up by the XMP scan below
      } else if (parent === 'ilst') {
        // Item: either a 4-char code (©too) or a 1-based index into the mdta keys
        const index = buf.readUInt32BE(o + 4);
        const name = keyNames.length && index >= 1 && index <= keyNames.length ? keyNames[index - 1] : type;
        const value = atomText(bodyStart, boxEnd);
        if (value) md.raw[name] = value;
      } else if (parent === 'udta' && type in UDTA_KEYS) {
        const value = atomText(bodyStart, boxEnd);
        if (value) md.raw[type] = value;
      }

      if (CONTAINERS.has(type)) {
        let childStart = bodyStart;
        // MP4 "meta" is a full box (4 bytes version/flags); QuickTime "meta" is not
        if (type === 'meta' && bodyStart + 8 <= boxEnd && buf.readUInt32BE(bodyStart) === 0) {
          const next = buf.toString('latin1', bodyStart + 8, bodyStart + 12);
          if (/^[a-z©]{4}$/i.test(next) || next === 'hdlr') childStart = bodyStart + 4;
        }
        walk(childStart, boxEnd, type);
      }
      o = boxEnd;
    }
  };
  walk(0, buf.length, '');

  const r = md.raw;
  md.encoder = r['©too'] || r['©enc'];
  md.software = r['com.apple.quicktime.software'] || r['©swr'] || (r['com.android.version'] ? `Android ${r['com.android.version']}` : undefined);
  md.cameraMake = r['com.apple.quicktime.make'] || r['©mak'] || r['com.android.manufacturer'];
  md.cameraModel = r['com.apple.quicktime.model'] || r['©mod'] || r['com.android.model'];
  md.creationTime = r['com.apple.quicktime.creationdate'] || md.creationTime || r['©day'];
  md.location = r['com.apple.quicktime.location.ISO6709'] || r['©xyz'];
  for (const k of ['©too', '©swr', '©enc', 'com.apple.quicktime.software', 'com.apple.quicktime.author']) if (r[k]) md.tools.push(r[k]);
}

/** Matroska variable-length integer at `o`: returns [value, length] (value without the length marker). */
function vint(buf: Buffer, o: number): [number, number] | null {
  const first = buf[o];
  if (first === undefined || first === 0) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || o + len > buf.length) return null;
  let value = first & (0xff >> len);
  for (let i = 1; i < len; i++) value = value * 256 + buf[o + i];
  return [value, len];
}

function parseWebm(buf: Buffer, md: VideoMetadata) {
  // Segment Info and Tags are usually near the start (Tags may also be at the end); scan both ends.
  const regions: Array<[number, number]> = [[0, Math.min(buf.length, 2_000_000)]];
  if (buf.length > 2_000_000) regions.push([Math.max(2_000_000, buf.length - 1_000_000), buf.length]);
  const readString = (idOffset: number, idLen: number): string | undefined => {
    const v = vint(buf, idOffset + idLen);
    if (!v) return undefined;
    const [size, len] = v;
    if (size <= 0 || size > 512) return undefined;
    const t = cleanText(buf.toString('utf8', idOffset + idLen + len, idOffset + idLen + len + size));
    return isPrintable(t) ? t : undefined;
  };
  let pendingTagName: string | undefined;
  for (const [start, end] of regions) {
    for (let o = start; o < end - 4; o++) {
      const b0 = buf[o];
      const b1 = buf[o + 1];
      if (b0 === 0x4d && b1 === 0x80) {
        const s = readString(o, 2);
        if (s && !md.raw.MuxingApp) md.raw.MuxingApp = s;
      } else if (b0 === 0x57 && b1 === 0x41) {
        const s = readString(o, 2);
        if (s && !md.raw.WritingApp) md.raw.WritingApp = s;
      } else if (b0 === 0x44 && b1 === 0x61 && buf[o + 2] === 0x88 && o + 11 <= end) {
        // DateUTC: 8-byte signed nanoseconds since 2001-01-01
        const ns = buf.readBigInt64BE(o + 3);
        const ms = Date.UTC(2001, 0, 1) + Number(ns / 1_000_000n);
        if (ms > Date.UTC(2001, 0, 2) && ms < Date.now() + 366 * 86400_000 && !md.raw.DateUTC) md.raw.DateUTC = new Date(ms).toISOString();
      } else if (b0 === 0x45 && b1 === 0xa3) {
        pendingTagName = readString(o, 2);
      } else if (b0 === 0x44 && b1 === 0x87 && pendingTagName) {
        const s = readString(o, 2);
        if (s) md.raw[pendingTagName.toUpperCase()] = s;
        pendingTagName = undefined;
      }
    }
  }
  const r = md.raw;
  md.encoder = r.ENCODER || r.MuxingApp;
  md.software = r.WritingApp;
  md.creationTime = r.CREATION_TIME || r.DATE_RECORDED || r.DateUTC;
  for (const k of ['MuxingApp', 'WritingApp', 'ENCODER', 'ENCODED_BY']) if (r[k]) md.tools.push(r[k]);
}

/** XMP packet anywhere in the file (MP4 uuid box, udta XMP_, Matroska tag): tool and source-type fields. */
function parseXmp(buf: Buffer, md: VideoMetadata) {
  const s = buf.toString('latin1');
  const start = s.indexOf('<x:xmpmeta');
  if (start === -1) return;
  const end = s.indexOf('</x:xmpmeta>', start);
  const xmp = Buffer.from(s.slice(start, end === -1 ? start + 200_000 : end + 12), 'latin1').toString('utf8');
  const grab = (re: RegExp) => Array.from(xmp.matchAll(re)).map((m) => cleanText(m[1])).filter(Boolean);
  const creatorTools = [...grab(/xmp:CreatorTool="([^"]{1,200})"/g), ...grab(/<xmp:CreatorTool>([^<]{1,200})</g)];
  const agents = [...grab(/stEvt:softwareAgent="([^"]{1,200})"/g), ...grab(/<stEvt:softwareAgent>([^<]{1,200})</g)];
  const dst = [
    ...grab(/DigitalSourceType="([^"]{1,300})"/gi),
    ...grab(/<Iptc4xmpExt:DigitalSourceType>([^<]{1,300})</g),
    ...grab(/<plus:DigitalSourceType>([^<]{1,300})</g),
  ];
  if (creatorTools.length) md.raw['xmp:CreatorTool'] = creatorTools[0];
  md.tools.push(...creatorTools, ...agents);
  md.digitalSourceTypes.push(...dst);
}

export function readVideoMetadata(buf: Buffer): VideoMetadata {
  const md: VideoMetadata = { container: 'unknown', handlers: [], tools: [], digitalSourceTypes: [], raw: {} };
  try {
    if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') {
      md.container = 'mp4';
      parseMp4(buf, md);
    } else if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) {
      md.container = 'webm';
      parseWebm(buf, md);
    }
    parseXmp(buf, md);
  } catch (err) {
    console.warn('[VideoMetadata] parse error:', (err as Error).message);
  }
  md.tools = Array.from(new Set(md.tools.filter(Boolean)));
  return md;
}

// Generators that write their name into video metadata. Kept specific to avoid matching real editors
// (e.g. "LumaFusion" is a real video editor, so only "Luma AI" / "Dream Machine" count).
const AI_VIDEO_GENERATORS =
  /\b(Sora|OpenAI|Runway(?:ML)?|Gen-?[234]\b|Pika(?: ?Labs)?|Kling|Kuaishou|Luma AI|Dream Machine|Veo\b|Google Veo|Imagen Video|Hailuo|MiniMax|Synthesia|HeyGen|D-ID|Haiper|Stable Video Diffusion|SVD-XT|AnimateDiff|ComfyUI|Vidu|PixVerse|Genmo|Mochi|Hunyuan ?Video|Wan ?2\.\d|CogVideo|Invideo AI|Midjourney)\b/i;
const FACE_APPS = /\b(Reface|FaceApp|DeepFaceLab|FaceSwap|Faceswap|FaceFusion|Roop|DeepFaceLive|Swapface|Facemagic)\b/i;
const EDITORS =
  /\b(Adobe Premiere|Premiere Pro|After Effects|Final Cut|DaVinci Resolve|iMovie|CapCut|InShot|KineMaster|Filmora|VN Video Editor|LumaFusion|Vegas Pro|Shotcut|Clipchamp|Canva|Splice|Videoleap)\b/i;
// No trailing \b: version numbers follow directly ("Lavf59.27.100").
const REENCODERS = /\b(Lavf|Lavc|FFmpeg|libavformat|HandBrake|x264|x265|YouTube|WhatsApp|Telegram)/i;
const AI_SOURCE = /(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia|compositeSynthetic)/i;

export function videoMetadataFlags(md: VideoMetadata): MetadataFlag[] {
  const flags: MetadataFlag[] = [];
  const aiSource = md.digitalSourceTypes.find((t) => AI_SOURCE.test(t));
  if (aiSource) {
    flags.push({ code: 'iptc_ai_source', severity: 'strong', message: `The file's XMP metadata declares an AI source type (${aiSource.split('/').pop()}).` });
  }
  const gen = md.tools.find((t) => AI_VIDEO_GENERATORS.test(t));
  if (gen) flags.push({ code: 'ai_generator_tool', severity: 'strong', message: `The metadata names an AI video generator as the creating tool: "${gen}".` });
  const face = md.tools.find((t) => FACE_APPS.test(t));
  if (face) flags.push({ code: 'face_app', severity: 'moderate', message: `The metadata names a face-swap / face-editing app: "${face}".` });
  const editor = md.tools.find((t) => EDITORS.test(t));
  if (editor) flags.push({ code: 'editor', severity: 'weak', message: `Edited or exported with a video editor ("${editor}"). Editing is common and is not a sign of fakery by itself.` });
  const reenc = md.tools.find((t) => REENCODERS.test(t));
  if (reenc && !editor) {
    flags.push({
      code: 'reencoded',
      severity: 'info',
      message: `Re-encoded or converted by "${reenc}". This is normal for downloaded, converted or social-media videos, and removes most original camera metadata.`,
    });
  }
  return flags;
}

export function checkVideoMetadata(buffer: Buffer): ImageSignalResult {
  const md = readVideoMetadata(buffer);
  const flags = videoMetadataFlags(md);
  const engine = 'TruthCheck video container parser';
  const camera = [md.cameraMake, md.cameraModel].filter(Boolean).join(' ');
  const details = {
    flags,
    container: md.container === 'unknown' ? undefined : md.brand ? `${md.container} (${md.brand})` : md.container,
    encoder: md.encoder,
    software: md.software,
    cameraMake: md.cameraMake,
    cameraModel: md.cameraModel,
    creationTime: md.creationTime,
    location: md.location,
    handlers: md.handlers.slice(0, 6),
    tools: md.tools.slice(0, 8),
  };
  const base = { label: 'Video metadata (container)', engine, details } as const;

  if (md.container === 'unknown') {
    return { ...signal('metadata', { status: 'skipped', finding: 'neutral', strength: 'weak', engine, summary: 'Unrecognised video container: metadata was not read.', details }), label: base.label };
  }
  const strong = flags.filter((f) => f.severity === 'strong');
  const moderate = flags.filter((f) => f.severity === 'moderate');
  if (strong.length) {
    return { ...signal('metadata', { status: 'ran', finding: 'ai_generated', strength: 'strong', engine, summary: strong[0].message, details }), label: base.label };
  }
  if (moderate.length) {
    return { ...signal('metadata', { status: 'ran', finding: 'suspicious', strength: 'moderate', engine, summary: moderate.map((f) => f.message).join(' '), details }), label: base.label };
  }
  const parts: string[] = [];
  if (camera) parts.push(`Recorded with ${camera}${md.creationTime ? ` on ${md.creationTime.slice(0, 10)}` : ''}.`);
  else parts.push('No camera make/model recorded (normal for downloaded, edited or social-media videos).');
  for (const f of flags) parts.push(f.message);
  parts.push('Metadata can be removed or forged, so it is weak evidence either way.');
  return {
    ...signal('metadata', { status: 'ran', finding: camera ? 'supports_real' : 'neutral', strength: 'weak', engine, summary: parts.join(' '), details }),
    label: base.label,
  };
}
