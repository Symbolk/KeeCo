#!/usr/bin/env node
/** Builds only isolated native-test assets; never modifies the production bundle. */
import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import { mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trustedAliases } from '../../apps/mobile/scripts/trusted-aliases.mjs';
import {
  trustedSupportedSyntax,
  trustedForbiddenInputs
} from '../../apps/mobile/scripts/trusted-build-policy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, '.local/mobile-result-transfer-fixture.js');
const android = resolve(
  root,
  'apps/mobile/android/app/src/androidTest/assets/mobile-result-transfer-fixture.js'
);
const nodeNames = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);
await mkdir(dirname(output), { recursive: true });
const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['tests/fixtures/mobile-result-transfer-entry.ts'],
  outfile: output,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  supported: trustedSupportedSyntax,
  alias: trustedAliases(root),
  metafile: true,
  plugins: [
    {
      name: 'reject-node',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, (input) =>
          nodeNames.has(input.path)
            ? { errors: [{ text: `Native test fixture forbids ${input.path}` }] }
            : null
        );
      }
    }
  ]
});
for (const input of Object.keys(bundle.metafile.inputs)) {
  if (trustedForbiddenInputs.some((rule) => rule.pattern.test(input)))
    throw new Error(`Native test fixture contains forbidden dependency: ${input}`);
}
await mkdir(dirname(android), { recursive: true });
await copyFile(output, android);
console.log(
  JSON.stringify({ output, android, modules: Object.keys(bundle.metafile.inputs).length })
);
