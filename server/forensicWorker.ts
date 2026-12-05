import fs from 'fs';
import { LoadedMedia, writeTempMedia } from './mediaUtils';
import { runPythonJson } from './pythonRunner';

/**
 * Runs the Python forensic worker (OpenCV + PyWavelets: noise level, ELA, video frames) on the given media.
 * Returns the parsed JSON, or null when Python / its packages are unavailable.
 */
export async function runForensicWorker(media: LoadedMedia, mode: 'image' | 'video'): Promise<any | null> {
  const tempFile = writeTempMedia(media);
  try {
    const outcome = await runPythonJson('forensic_worker.py', [tempFile, mode]);
    if (outcome.ok) return outcome.data;
    console.warn('[Forensics Worker]', outcome.message);
    return null;
  } finally {
    fs.unlink(tempFile, () => {});
  }
}
