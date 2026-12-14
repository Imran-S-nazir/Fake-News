import fs from 'fs';
import os from 'os';
import path from 'path';
import { safeFetch } from './safeFetch';

export interface LoadedMedia {
  buffer: Buffer;
  mimeType: string;
}

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export function isDataUrl(value: string): boolean {
  return /^data:[\w/+.-]+;base64,/.test(value);
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function sniffMime(buf: Buffer, fallback: string): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (buf.length >= 6 && buf.toString('ascii', 0, 6) === '#!AMR\n') return 'audio/amr';
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') return 'audio/mpeg';
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'audio/aac'; // ADTS AAC
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'audio/mpeg'; // MP3 frame
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    // .m4a / voice memos are MP4 files with an audio brand (or uploaded as audio/*)
    const brand = buf.toString('ascii', 8, 12);
    return /^M4[ABP]/.test(brand) || fallback.startsWith('audio/') ? 'audio/mp4' : 'video/mp4';
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  return fallback;
}

/** Loads a data: URL or http(s) URL into memory. Returns null when it cannot be fetched. */
export async function loadMedia(source: string): Promise<LoadedMedia | null> {
  try {
    if (isDataUrl(source)) {
      const [header, data] = source.split(',', 2);
      const declared = header.slice(5, header.indexOf(';'));
      const buffer = Buffer.from(data, 'base64');
      return { buffer, mimeType: sniffMime(buffer, declared) };
    }
    if (isHttpUrl(source)) {
      // safeFetch refuses localhost / private / cloud-metadata addresses, including via redirects (SSRF).
      const res = await safeFetch(source, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TruthCheck/2.5' },
        timeoutMs: 15000,
        maxBytes: MAX_MEDIA_BYTES,
      });
      if (!res.ok) return null;
      const buffer = res.body;
      const declared = (res.contentType || 'application/octet-stream').split(';')[0].trim();
      return { buffer, mimeType: sniffMime(buffer, declared) };
    }
  } catch (err) {
    console.warn('[Media] Failed to load media source:', (err as Error).message);
  }
  return null;
}

/** Writes media to a temp file so external tools (Python/OpenCV) can read it. Caller must delete it. */
export function writeTempMedia(media: LoadedMedia): string {
  const ext = media.mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
  const file = path.join(os.tmpdir(), `truthcheck-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
  fs.writeFileSync(file, media.buffer);
  return file;
}

export interface ExifSummary {
  cameraMake?: string;
  cameraModel?: string;
  softwareUsed?: string;
  originalDate?: string;
  gpsCoordinates?: string;
  /** EXIF DateTimeOriginal (capture time) and DateTime (last modification), when present. */
  dateTimeOriginal?: string;
  modifyDate?: string;
  /** PixelXDimension / PixelYDimension recorded by the camera. */
  exifWidth?: number;
  exifHeight?: number;
  hasExif: boolean;
}

/** Minimal JPEG EXIF reader (IFD0 + Exif sub-IFD + GPS). */
export function readJpegExif(buf: Buffer): ExifSummary {
  const empty: ExifSummary = { hasExif: false };
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return empty;

  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) return empty;
    const marker = buf[offset + 1];
    const size = buf.readUInt16BE(offset + 2);
    if (marker === 0xe1 && buf.toString('ascii', offset + 4, offset + 8) === 'Exif') {
      try {
        return parseTiff(buf.subarray(offset + 10, offset + 2 + size));
      } catch {
        return empty;
      }
    }
    if (marker === 0xda) break; // start of scan; no more metadata
    offset += 2 + size;
  }
  return empty;
}

function parseTiff(tiff: Buffer): ExifSummary {
  const little = tiff.toString('ascii', 0, 2) === 'II';
  const u16 = (o: number) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (little ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));

  const readIfd = (start: number): Map<number, { type: number; count: number; valueOffset: number }> => {
    const entries = new Map<number, { type: number; count: number; valueOffset: number }>();
    if (start <= 0 || start + 2 > tiff.length) return entries;
    const n = u16(start);
    for (let i = 0; i < n; i++) {
      const e = start + 2 + i * 12;
      if (e + 12 > tiff.length) break;
      entries.set(u16(e), { type: u16(e + 2), count: u32(e + 4), valueOffset: e + 8 });
    }
    return entries;
  };

  const readAscii = (entry?: { type: number; count: number; valueOffset: number }) => {
    if (!entry || entry.type !== 2) return undefined;
    const start = entry.count > 4 ? u32(entry.valueOffset) : entry.valueOffset;
    return tiff.toString('latin1', start, start + entry.count).replace(/\0+$/, '').trim() || undefined;
  };

  const readRationals = (entry?: { type: number; count: number; valueOffset: number }) => {
    if (!entry || entry.type !== 5) return undefined;
    const start = u32(entry.valueOffset);
    const out: number[] = [];
    for (let i = 0; i < entry.count; i++) {
      const den = u32(start + i * 8 + 4);
      out.push(den ? u32(start + i * 8) / den : 0);
    }
    return out;
  };

  const ifd0 = readIfd(u32(4));
  const exifPtr = ifd0.get(0x8769);
  const exif = exifPtr ? readIfd(u32(exifPtr.valueOffset)) : new Map();
  const gpsPtr = ifd0.get(0x8825);
  const gps = gpsPtr ? readIfd(u32(gpsPtr.valueOffset)) : new Map();

  let gpsCoordinates: string | undefined;
  const lat = readRationals(gps.get(2));
  const lon = readRationals(gps.get(4));
  if (lat && lon && lat.length === 3 && lon.length === 3) {
    const latRef = readAscii(gps.get(1)) || 'N';
    const lonRef = readAscii(gps.get(3)) || 'E';
    const toDeg = (d: number[]) => (d[0] + d[1] / 60 + d[2] / 3600).toFixed(4);
    gpsCoordinates = `${toDeg(lat)}° ${latRef}, ${toDeg(lon)}° ${lonRef}`;
  }

  const readInt = (entry?: { type: number; count: number; valueOffset: number }) => {
    if (!entry) return undefined;
    if (entry.type === 3) return u16(entry.valueOffset);
    if (entry.type === 4) return u32(entry.valueOffset);
    return undefined;
  };

  const summary: ExifSummary = {
    dateTimeOriginal: readAscii(exif.get(0x9003)),
    modifyDate: readAscii(ifd0.get(0x0132)),
    exifWidth: readInt(exif.get(0xa002)),
    exifHeight: readInt(exif.get(0xa003)),
    cameraMake: readAscii(ifd0.get(0x010f)),
    cameraModel: readAscii(ifd0.get(0x0110)),
    softwareUsed: readAscii(ifd0.get(0x0131)),
    originalDate: readAscii(exif.get(0x9003)) || readAscii(ifd0.get(0x0132)),
    gpsCoordinates,
    hasExif: false,
  };
  summary.hasExif = !!(summary.cameraMake || summary.cameraModel || summary.softwareUsed || summary.originalDate);
  return summary;
}
