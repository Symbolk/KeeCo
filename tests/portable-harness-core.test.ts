import { webcrypto } from 'node:crypto';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { trustedAliases } from '../apps/mobile/scripts/trusted-aliases.mjs';
import { expect, it } from 'vitest';

it('mounts the shared generation and agent loop without Node while preserving concurrent async initiators', async () => {
  const result = await build({
    entryPoints: ['tests/fixtures/portable-harness-entry.ts'],
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    supported: { 'async-await': false, 'async-generator': false },
    format: 'iife',
    globalName: 'HarnessFixture',
    metafile: true,
    alias: trustedAliases(resolve('.'))
  });
  expect(
    Object.keys(result.metafile!.inputs).some((path) =>
      /(?:^node:|platform-node|\/internal\.ts$)/u.test(path)
    )
  ).toBe(false);
  const fixture = runInNewContext(`${result.outputFiles[0]!.text}; HarnessFixture`, {
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    AbortSignal,
    URL,
    console
  }) as { verifyContext(): Promise<unknown>; verifyLoop(): Promise<Record<string, unknown>> };
  expect(await fixture.verifyContext()).toEqual({
    result: [
      ['first', 'first-nested', 'first'],
      ['second', 'second-nested', 'second']
    ],
    outside: undefined
  });
  const loop = await fixture.verifyLoop();
  expect(loop).toMatchObject({
    initiated: true,
    end: { reason: { kind: 'completed' } },
    checkpoint: [1, 2],
    bytes: [3, 4]
  });
});

it('reports an unhandled rejection to the native failure port without depending on console', async () => {
  const built = await build({
    stdin: {
      contents: `import { installPortableRuntimePlatform } from '@keeco/harness/platform-portable';
      let count = 0;
      installPortableRuntimePlatform({ onUnhandledRejection: () => { count += 1; } });
      export function reject() { void Promise.reject(new Error('controlled asynchronous fault')); }
      export function failures() { return count; }`,
      resolveDir: resolve('.')
    },
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    supported: { 'async-await': false, 'async-generator': false },
    format: 'iife',
    globalName: 'UnhandledFixture',
    alias: trustedAliases(resolve('.'))
  });
  const fixture = runInNewContext(`${built.outputFiles[0]!.text}; UnhandledFixture`, {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    TextEncoder,
    TextDecoder,
    console: undefined
  }) as { reject(): void; failures(): number };
  fixture.reject();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(fixture.failures()).toBe(1);
});
