import { build } from 'esbuild';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('bundles the original declaration authority for a host without Node or implicit async scope', async () => {
  const { trustedAliases } = await import('../apps/mobile/scripts/trusted-aliases.mjs');
  const result = await build({
    entryPoints: [
      'packages/execution-plane/src/application-permission-declarations-core.ts',
      'packages/app-store/src/portable.ts',
      'apps/mobile/host/trusted-device-application.ts'
    ],
    outdir: '.local/unused-portable-test',
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    metafile: true,
    alias: trustedAliases(resolve('.')),
    plugins: [
      {
        name: 'deny-node',
        setup(builder) {
          builder.onResolve({ filter: /^node:/ }, ({ path }) => ({
            errors: [{ text: `Node forbidden: ${path}` }]
          }));
        }
      }
    ]
  });
  expect(
    Object.keys(result.metafile!.inputs).some((path) =>
      path.includes('app-store-native-definitions')
    )
  ).toBe(false);
  expect(
    Object.keys(result.metafile!.inputs).some((path) =>
      path.includes('application-permission-declarations-core')
    )
  ).toBe(true);
});
