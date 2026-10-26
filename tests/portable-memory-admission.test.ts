import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { expect, it } from 'vitest';
import { trustedAliases } from '../apps/mobile/scripts/trusted-aliases.mjs';

it('keeps awaited re-entry admitted while refusing another async chain after close in the portable realm', async () => {
  const bundle = await build({
    entryPoints: ['tests/fixtures/portable-memory-admission.ts'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'memoryAdmission',
    target: 'es2016',
    write: false,
    metafile: true,
    alias: trustedAliases(process.cwd())
  });
  expect(
    Object.keys(bundle.metafile!.inputs).some((path) =>
      /node:|engine\/src\/admission\.ts$/.test(path)
    )
  ).toBe(false);
  const context = createContext({ setTimeout, clearTimeout });
  runInContext(bundle.outputFiles[0]!.text, context);
  expect(await runInContext('memoryAdmission.exercise()', context)).toEqual({
    nested: true,
    refused: true,
    drainedWhileActive: false,
    drained: true
  });
});
