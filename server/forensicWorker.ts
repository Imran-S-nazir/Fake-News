import fs from 'fs';
import { LoadedMedia, writeTempMedia } from './mediaUtils';
import { runPythonJson } from './pythonRunner';

/**
 * Runs the Python forensic worker (OpenCV + PyWavelets: noise level, ELA, video frames) on the given media.
 * Returns the parsed JSON, or null when Python / its packages are unavailable.
 */
export async function runForensicWorker(media: LoadedMedia, mode: 'image' | 'video', opts: { keyFrames?: number } = {}): Promise<any | null> {
  const tempFile = writeTempMedia(media);
  try {
    const args = [tempFile, mode];
    // Video: also return this many representative frames (JPEG data URLs) for the AI classifier and Gemini
    if (mode === 'video' && opts.keyFrames) args.push(String(opts.keyFrames));
    const outcome = await runPythonJson('forensic_worker.py', args);
    if (outcome.ok) return outcome.data;
    console.warn('[Forensics Worker]', outcome.message);
    return null;
  } finally {
    fs.unlink(tempFile, () => {});
  }
}
