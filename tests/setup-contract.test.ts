import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { configSchema, configurationDeprecations } from '../packages/config/src/index.js';
import YAML from 'yaml';

const roots: string[] = [];
const setup = resolve('scripts/setup.mjs');
function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'keeco-setup-contract-'));
  roots.push(root);
  return root;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('prepares an isolated desktop config with no remote database or secrets and preserves edits', () => {
  const root = workspace();
  execFileSync(process.execPath, [setup], { cwd: root });
  const local = join(root, 'config/local.yaml');
  const hostConfig = join(root, '.local/personal/config.yaml');
  expect(realpathSync(local)).toBe(realpathSync(hostConfig));
  const config = configSchema.parse(YAML.parse(readFileSync(local, 'utf8')));
  expect(realpathSync(config.personal!.dataRoot!)).toBe(
    realpathSync(join(root, '.local/personal'))
  );
  expect(config.database).toBeNull();
  expect(config.secrets).toBeNull();
  expect(config.models).toBeNull();
  writeFileSync(hostConfig, '# retained owner configuration\n');
  execFileSync(process.execPath, [setup], { cwd: root });
  expect(readFileSync(local, 'utf8')).toBe('# retained owner configuration\n');
});

it('preserves existing broken symlinks instead of replacing a user config', () => {
  const root = workspace();
  mkdirSync(join(root, 'config'));
  symlinkSync('unavailable.yaml', join(root, 'config/local.yaml'));
  expect(execFileSync(process.execPath, [setup], { cwd: root, encoding: 'utf8' })).toContain(
    'Keeping existing'
  );
});

it('does not activate a preexisting non-desktop profile during default setup', () => {
  const root = workspace();
  mkdirSync(join(root, '.local/personal'), { recursive: true });
  const filename = join(root, '.local/personal/config.yaml');
  const original = 'database:\n  connectionString: postgresql://database.example.com/store\n';
  writeFileSync(filename, original);
  expect(() => execFileSync(process.execPath, [setup], { cwd: root, stdio: 'pipe' })).toThrow();
  expect(readFileSync(filename, 'utf8')).toBe(original);
  expect(() => realpathSync(join(root, 'config/local.yaml'))).toThrow();
});

it('creates the generic Web template only when explicitly selected', () => {
  const root = workspace();
  execFileSync(process.execPath, [setup, '--web'], { cwd: root });
  const config = configSchema.parse(
    YAML.parse(readFileSync(join(root, 'config/local.yaml'), 'utf8'))
  );
  expect(config.personal).toBeNull();
  expect(config.database).toBeNull();
});

it('warns about ignored configuration without exposing or deleting recovery secrets', () => {
  const config = configSchema.parse({
    identity: { mode: 'local-default', legacyPasswordPepper: 'private-recovery-value' }
  });
  const warnings = configurationDeprecations(config);
  expect(warnings).toHaveLength(2);
  expect(warnings.join('\n')).not.toContain('private-recovery-value');
  expect(config.identity.legacyPasswordPepper).toBe('private-recovery-value');
  expect(configurationDeprecations(configSchema.parse({}))).toEqual([]);
});
