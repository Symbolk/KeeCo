import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { ensureImmutableDirectory } from './helpers/immutable-directory-cache.js';

it('publishes a matching snapshot and key across competing processes without replacing readers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-cache-race-'));
  const destination = join(root, 'template');
  const helper = pathToFileURL(
    join(process.cwd(), 'tests/helpers/immutable-directory-cache.ts')
  ).href;
  const script = `
    import { ensureImmutableDirectory } from ${JSON.stringify(helper)};
    import { writeFile, readFile, readdir } from 'node:fs/promises';
    import { setTimeout } from 'node:timers/promises';
    const destination = process.argv[1];
    await ensureImmutableDirectory(destination, async staging => {
      await writeFile(staging + '/snapshot', String(process.pid));
      await writeFile(process.argv[2] + '/' + process.pid, 'ready');
      const deadline = Date.now() + 10_000;
      while ((await readdir(process.argv[2])).length < 4) {
        if (Date.now() > deadline) throw new Error('builders did not rendezvous');
        await setTimeout(10);
      }
      await writeFile(staging + '/key', String(process.pid));
    });
    if (await readFile(destination + '/snapshot', 'utf8') !== await readFile(destination + '/key', 'utf8'))
      throw new Error('snapshot/key mismatch');
  `;
  const child = () =>
    new Promise<void>((resolve, reject) => {
      const process = spawn(globalThis.process.execPath, [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        script,
        destination,
        join(root, 'barrier')
      ]);
      let errors = '';
      process.stderr.on('data', (chunk) => {
        errors += chunk;
      });
      process.on('error', reject);
      process.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(errors || `exit ${code}`))
      );
    });
  try {
    await mkdir(join(root, 'barrier'));
    await Promise.all([child(), child(), child(), child()]);
    const before = await readFile(join(destination, 'snapshot'), 'utf8');
    await ensureImmutableDirectory(destination, async () => {
      throw new Error('must reuse published template');
    });
    expect(await readFile(join(destination, 'key'), 'utf8')).toBe(before);
    expect(await readdir(root)).toEqual(['barrier', 'template']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 15_000);

it('does not publish a failed build and allows a later retry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-cache-failure-'));
  const destination = join(root, 'template');
  try {
    await expect(
      ensureImmutableDirectory(destination, async (staging) => {
        await writeFile(join(staging, 'snapshot'), 'incomplete');
        throw new Error('interrupted build');
      })
    ).rejects.toThrow('interrupted build');
    expect(await readdir(root)).toEqual([]);
    await ensureImmutableDirectory(destination, async (staging) => {
      await writeFile(join(staging, 'snapshot'), 'complete');
    });
    expect(await readFile(join(destination, 'snapshot'), 'utf8')).toBe('complete');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
