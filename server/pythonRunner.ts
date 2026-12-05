import { execFile } from 'child_process';
import path from 'path';

const PYTHON_CANDIDATES = process.env.PYTHON_BIN
  ? [process.env.PYTHON_BIN]
  : process.platform === 'win32'
  ? ['python', 'py']
  : ['python3', 'python'];

let resolvedPython: string | null = null;

// Flat shape (not a discriminated union): the project compiles without strictNullChecks, which union narrowing needs
export interface PythonOutcome {
  ok: boolean;
  data?: any;
  reason?: 'no_python' | 'timeout' | 'failed' | 'script_error';
  message?: string;
}

function exec(bin: string, args: string[], timeoutMs: number, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, cwd, windowsHide: true }, (error, stdout, stderr) => {
      if (error) return reject(Object.assign(error, { stderr }));
      resolve(stdout);
    });
  });
}

/**
 * Runs `python <script> ...args` and parses the last stdout line as JSON.
 * `bin` overrides interpreter discovery (e.g. a separate venv for TruFor).
 * A JSON object with an `error` field is returned as { ok: false, reason: 'script_error', data }.
 */
export async function runPythonJson(
  script: string,
  args: string[],
  opts: { timeoutMs?: number; bin?: string; cwd?: string } = {}
): Promise<PythonOutcome> {
  const scriptPath = path.isAbsolute(script) ? script : path.join(process.cwd(), 'server', script);
  const candidates = opts.bin ? [opts.bin] : resolvedPython ? [resolvedPython] : PYTHON_CANDIDATES;
  for (const bin of candidates) {
    try {
      const stdout = await exec(bin, [scriptPath, ...args], opts.timeoutMs ?? 60000, opts.cwd);
      if (!opts.bin) resolvedPython = bin;
      const parsed = JSON.parse(stdout.trim().split(/\r?\n/).pop() || '{}');
      if (parsed && parsed.error) return { ok: false, reason: 'script_error', message: String(parsed.error), data: parsed };
      return { ok: true, data: parsed };
    } catch (err: any) {
      if (err.code === 'ENOENT') continue; // interpreter not found, try the next one
      if (err.killed || err.signal === 'SIGTERM') return { ok: false, reason: 'timeout', message: `${path.basename(scriptPath)} timed out` };
      const tail = err.stderr?.toString().slice(-500) || err.message;
      return { ok: false, reason: 'failed', message: tail };
    }
  }
  return {
    ok: false,
    reason: 'no_python',
    message: 'No Python interpreter found. Set PYTHON_BIN or install Python 3.9+ and `pip install -r requirements.txt`.',
  };
}
