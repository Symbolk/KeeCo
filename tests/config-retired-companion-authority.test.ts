import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it('loads a deployment file with retired Kee worker and browser push settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-retired-companion-config-'));
  roots.push(root);
  const file = join(root, 'deployment.yaml');
  await writeFile(
    file,
    'companionWorkerAuthority: retired-companion-worker\nnotificationPush:\n  privateKeyFile: removed-key\nlogging:\n  level: silent\n'
  );
  const loaded = await loadConfig(file);
  expect(loaded.logging.level).toBe('silent');
  expect('companionWorkerAuthority' in loaded).toBe(false);
  expect('notificationPush' in loaded).toBe(false);
});
