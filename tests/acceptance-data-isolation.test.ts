import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const directory = resolve('scripts/acceptance');
const retired = readdirSync(directory).filter(
  (name) => /^p19-live-batch.*\.mjs$/.test(name) || name === 'standard-mcp-live.mjs'
);

describe('shared database acceptance retirement', () => {
  it('guards every historical mutating entry before its other imports', () => {
    expect(retired).toEqual(
      expect.arrayContaining(['p19-live-batch14-gateway-accounts.mjs', 'standard-mcp-live.mjs'])
    );
    for (const name of retired) {
      expect(readFileSync(resolve(directory, name), 'utf8').split('\n')[0]).toBe(
        "import './retired-shared-live-acceptance.mjs';"
      );
    }
  });

  it('rejects execution before fetch, database access, or credential validation', () => {
    const entry = new URL(
      '../scripts/acceptance/p19-live-batch14-gateway-accounts.mjs',
      import.meta.url
    );
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `globalThis.fetch = () => { throw new Error('NETWORK_WAS_CALLED'); }; await import(${JSON.stringify(entry.href)});`
      ],
      { encoding: 'utf8', timeout: 10000 }
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Shared-database acceptance scripts are retired');
    expect(result.stderr).not.toContain('NETWORK_WAS_CALLED');
    expect(result.stderr).not.toContain('KEECO_P19_PASSWORD is required');
  });
});
