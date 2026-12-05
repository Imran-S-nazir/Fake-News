import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TRUTHCHECK_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'truthcheck-stored-')), 'test.db');
const { parseStoredResult } = await import('../db');

test('history saved before the rename shows its noise analysis under the new field names', () => {
  const old = JSON.stringify({
    id: 'v1',
    media_forensics: { prnuAnalysis: { noiseBand: 'flat', status: 'Unusually flat noise', sensorNoiseVariance: 3.2 } },
  });
  const v = parseStoredResult(old);
  assert.deepEqual(v.media_forensics.noiseAnalysis, { noiseBand: 'flat', status: 'Unusually flat noise', noiseVariance: 3.2 });
  assert.equal('prnuAnalysis' in v.media_forensics, false);
});

test('current results and results without media are unchanged', () => {
  const current = { id: 'v2', media_forensics: { noiseAnalysis: { noiseBand: 'typical', status: 's', noiseVariance: 40 } } };
  assert.deepEqual(parseStoredResult(JSON.stringify(current)), current);
  assert.deepEqual(parseStoredResult('{"id":"v3","verdict":"FALSE"}'), { id: 'v3', verdict: 'FALSE' });
});

test('invalid JSON still throws so callers can fall back to the row columns', () => {
  assert.throws(() => parseStoredResult('{oops'));
});
