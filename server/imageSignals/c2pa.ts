import { ImageSignalResult } from '../../src/types';
import { runPythonJson } from '../pythonRunner';
import { signal, failed } from './shared';

const ENGINE = 'c2pa-python (Content Authenticity Initiative SDK)';

/** Cheap byte-level check for an embedded C2PA manifest (JUMBF box labelled "c2pa"), used when the SDK is missing. */
export function hasEmbeddedC2paMarker(buf: Buffer): boolean {
  const s = buf.toString('latin1');
  const jumb = s.indexOf('jumb');
  return (jumb !== -1 && s.indexOf('c2pa', jumb) !== -1) || s.includes('caBX');
}

/** Maps c2pa_check.py output to a signal result. Exported for tests. */
export function interpretC2pa(data: any): ImageSignalResult {
  if (!data?.present) {
    if (data?.unsupported) {
      return signal('c2pa', { status: 'skipped', finding: 'neutral', strength: 'weak', engine: ENGINE, summary: 'This file format is not supported by the C2PA reader.' });
    }
    if (data?.readError) return failed('c2pa', `Could not read Content Credentials: ${data.readError}`, ENGINE);
    return signal('c2pa', {
      status: 'ran',
      finding: 'neutral',
      strength: 'weak',
      engine: ENGINE,
      summary:
        'No Content Credentials found. Most images have none, and social platforms usually strip them, so this is not evidence either way.',
      details: { present: false },
    });
  }

  const state: string = data.validationState || 'Unknown';
  const trusted = state === 'Trusted';
  const invalid = state === 'Invalid';
  const ai: string[] = data.aiSourceTypes || [];
  const types: string[] = data.digitalSourceTypes || [];
  const signer = [data.signer?.commonName, data.signer?.issuer].filter(Boolean).join(' / ') || 'unknown signer';
  const details = {
    present: true,
    validationState: state,
    failures: data.failures || [],
    signer: data.signer,
    claimGenerator: data.claimGenerator,
    digitalSourceTypes: types,
    actions: data.actions || [],
    trustConfigured: !!data.trustConfigured,
  };
  const trustNote = data.trustConfigured ? '' : ' (no trust list configured, so signers cannot be shown as trusted)';

  if (ai.length) {
    return signal('c2pa', {
      status: 'ran',
      finding: 'ai_generated',
      strength: invalid ? 'moderate' : 'strong',
      engine: ENGINE,
      summary: `Content Credentials declare this image as AI-generated (${ai.map((t) => t.split('/').pop()).join(', ')}), signed by ${signer}${
        invalid ? '. The image was changed after signing.' : '.'
      }`,
      details: { ...details, trusted },
    });
  }
  if (invalid) {
    return signal('c2pa', {
      status: 'ran',
      finding: 'suspicious',
      strength: 'moderate',
      engine: ENGINE,
      summary: `Content Credentials are present but do not match the image (${(data.failures || []).join(', ') || 'validation failed'}): it was changed after it was signed.`,
      details,
    });
  }
  const isCapture = types.some((t) => /\/digitalCapture$|^digitalCapture$/.test(t));
  if (trusted && isCapture) {
    return signal('c2pa', {
      status: 'ran',
      finding: 'supports_real',
      strength: 'strong',
      engine: ENGINE,
      summary: `Valid Content Credentials from a trusted signer (${signer}) record this as a camera capture.`,
      details: { ...details, trusted },
    });
  }
  return signal('c2pa', {
    status: 'ran',
    finding: 'neutral',
    strength: trusted ? 'moderate' : 'weak',
    engine: ENGINE,
    summary: trusted
      ? `Valid Content Credentials from a trusted signer (${signer}). Recorded actions: ${(data.actions || []).join(', ') || 'none'}.`
      : `Content Credentials have a valid signature, but the signer (${signer}) is not on a trust list${trustNote}. Anyone can create such credentials, so they do not prove where the image came from.`,
    details: { ...details, trusted },
  });
}

export async function checkC2pa(tempFile: string, buffer: Buffer, timeoutMs: number): Promise<ImageSignalResult> {
  const outcome = await runPythonJson('c2pa_check.py', [tempFile], { timeoutMs });
  if (outcome.ok) return interpretC2pa(outcome.data);

  // SDK unavailable: we can still say whether a manifest is embedded, but not whether it is valid
  if (outcome.reason === 'no_python' || outcome.data?.unavailable) {
    const marker = hasEmbeddedC2paMarker(buffer);
    return signal('c2pa', {
      status: marker ? 'ran' : 'unavailable',
      finding: 'neutral',
      strength: 'weak',
      engine: 'byte-level marker check',
      summary: marker
        ? 'A Content Credentials manifest appears to be embedded, but it could not be validated (install c2pa-python to verify it).'
        : 'Content Credentials could not be checked: install c2pa-python (pip install -r requirements.txt).',
      details: { present: marker, validated: false },
    });
  }
  return failed('c2pa', `Content Credentials check failed: ${(outcome.message || "").slice(0, 200)}`, ENGINE);
}
