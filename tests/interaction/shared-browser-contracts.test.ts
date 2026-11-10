import { expect, it } from 'vitest';
import { build } from 'esbuild';

it('bundles the browser entry through public contracts without importing runtime workspaces', async () => {
  const result = await build({
    entryPoints: ['apps/mobile/src/trusted-device-execution.ts'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'esm',
    metafile: true
  });
  const workspaceInputs = Object.keys(result.metafile!.inputs).filter((path) =>
    path.startsWith('packages/')
  );
  expect(workspaceInputs.length).toBeGreaterThan(0);
  expect(workspaceInputs.filter((path) => !path.startsWith('packages/contracts/'))).toEqual([]);
});
