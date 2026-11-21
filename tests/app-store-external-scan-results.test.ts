import { expect, it } from 'vitest';
import { ExternalContentScanner } from '@keeco/plugin-platform/resources';
import {
  normalizeInstructions,
  normalizeSecrets
} from '../packages/imports/dist/scanning/external-scan-results.js';

// Synthetic engine documents exercise failure normalization only. Real detection is tested separately.
const report = () =>
  new ExternalContentScanner({ toolDirectory: '/missing-keeco-engines' }).scan({
    files: [],
    expectedInventoryDigest: '',
    sourceEvidenceDigest: null
  });
const file = { path: 'notes.md', content: Buffer.from('safe') };
it('rejects malformed JSON, unaccounted files/rules, skipped files and engine errors', async () => {
  const cases = [
    'malformed sensitive-fixture',
    JSON.stringify({
      version: '1.183.0',
      results: [],
      errors: [{ message: 'sensitive-fixture' }],
      paths: { scanned: [] },
      skipped_rules: []
    }),
    JSON.stringify({
      version: '1.183.0',
      results: [],
      errors: [],
      paths: { scanned: ['unknown'] },
      skipped_rules: []
    }),
    JSON.stringify({
      version: '1.183.0',
      results: [],
      errors: [],
      paths: { scanned: ['/source/0.txt'] },
      rules_by_engine: [],
      skipped_rules: []
    }),
    JSON.stringify({
      version: '1.183.0',
      results: [],
      errors: [],
      paths: { scanned: ['/source/0.txt'], skipped: ['/source/0.txt'] },
      rules_by_engine: [
        'prompt-override',
        'credential-egress',
        'active-command',
        'download-execute',
        'active-remote-content'
      ].map((id) => [`keeco.${id}`, 'OSS']),
      skipped_rules: []
    })
  ];
  for (const stdout of cases) {
    const result = await report();
    let error: unknown;
    try {
      normalizeInstructions(
        { code: 0, stdout, stderr: '' },
        new Map([['/source/0.txt', file]]),
        result
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('sensitive-fixture');
    expect(result.checks.instructions.status).toBe('not-run');
  }
});
it('rejects truncated secret coverage, engine errors, malformed reports and non-redacted fields', async () => {
  for (const output of [
    { code: 0, stdout: '[]', stderr: '7:31PM INF scanned ~3 bytes (3 bytes) in 1ms' },
    {
      code: 0,
      stdout: '[]',
      stderr: '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM WRN skipped source'
    },
    {
      code: 0,
      stdout: '[]',
      stderr:
        '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM WRN leaks found: 0 but skipped files'
    },
    {
      code: 0,
      stdout: '[]',
      stderr: '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM INF skipped source'
    },
    {
      code: 2,
      stdout: '[]',
      stderr: '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM INF no leaks found'
    },
    {
      code: 0,
      stdout: 'sensitive-fixture',
      stderr: '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM INF no leaks found'
    },
    {
      code: 1,
      stdout: JSON.stringify([
        { RuleID: 'github-pat', Secret: 'sensitive-fixture', Match: 'sensitive-fixture' }
      ]),
      stderr: '7:31PM INF scanned ~4 bytes (4 bytes) in 1ms\n7:31PM WRN leaks found: 1'
    }
  ]) {
    const result = await report();
    let error: unknown;
    try {
      normalizeSecrets(output, file, result);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('sensitive-fixture');
    expect(result.checks.secrets.files).toEqual([]);
  }
});
