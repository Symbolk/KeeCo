import './build-klein-application.mjs';
import './build-appweave-application.mjs';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { readApplicationPackage } from './read-application-package.mjs';
import { z } from 'zod';
import { appDefinitionSchema } from '../packages/contracts/dist/app-definition.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = resolve(root, 'packages/plugins/applications');
const output = resolve(root, 'packages/plugins/src/composition/application-packages.generated.ts');
const schemaDirectory = resolve(root, 'packages/contracts/schemas');
const schemaFile = resolve(schemaDirectory, 'app.schema.json');
const schema = await format(
  JSON.stringify({
    ...z.toJSONSchema(appDefinitionSchema, { target: 'draft-7' }),
    $id: 'urn:keeco:app:v1',
    title: 'KeeCo app.yaml',
    $comment:
      'Structural editor schema. Standard package intake additionally validates references, file inventory, limits and package integrity before admission.'
  }),
  { parser: 'json', printWidth: 100 }
);
const packages = [];
const keys = new Set();
for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) =>
  a.name.localeCompare(b.name)
)) {
  if (entry.name === 'README.md') continue;
  if (!entry.isDirectory() || entry.isSymbolicLink())
    throw new Error(`Expected application package directory: ${entry.name}`);
  const packageRoot = resolve(directory, entry.name);
  const { files, parsed } = await readApplicationPackage(packageRoot);
  if (keys.has(parsed.definition.key))
    throw new Error(`Duplicate application key: ${parsed.definition.key}`);
  keys.add(parsed.definition.key);
  packages.push({
    key: parsed.definition.key,
    files: files.map((file) => ({ path: file.path, base64: file.bytes.toString('base64') }))
  });
}
const generated = await format(
  `// Generated from packages/plugins/applications/**/app.yaml. Do not edit.\n// The source files are authoritative; this bundle only carries their exact bytes.\nexport const bundledApplicationPackages = ${JSON.stringify(packages)} as const;\n`,
  { parser: 'typescript', singleQuote: true, trailingComma: 'none', printWidth: 100 }
);
if (process.argv.includes('--check')) {
  if ((await readFile(schemaFile, 'utf8').catch(() => '')) !== schema)
    throw new Error('Application editor schema is stale. Run npm run applications:build.');
  if ((await readFile(output, 'utf8').catch(() => '')) !== generated)
    throw new Error('Application bundle is stale. Run npm run applications:build.');
} else {
  await mkdir(schemaDirectory, { recursive: true });
  await writeFile(schemaFile, schema);
  await writeFile(output, generated);
}
console.log(
  `Validated ${packages.length} app.yaml packages${process.argv.includes('--check') ? '; bundle is current' : '; wrote portable bundle'}.`
);
