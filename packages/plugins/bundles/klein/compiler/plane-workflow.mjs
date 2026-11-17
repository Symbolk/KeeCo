import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bundleLayout } from './bundle-layout.mjs';
import { packageFiles } from './compile-plugin.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function recognizePlaneWorkflow(source) {
  const root = await realpath(source);
  const lock = JSON.parse(await readFile(new URL('./upstream.lock.json', import.meta.url), 'utf8'));
  const spec = lock.planeWorkflow;
  try {
    const manifestPath = join(root, 'package.json');
    if ((await realpath(manifestPath)) !== manifestPath) return null;
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (manifest.name !== 'plane' || manifest.version !== spec.siteVersion) return null;
    for (const [file, expected] of Object.entries(spec.sourceFiles)) {
      const path = join(root, file);
      if ((await realpath(path)) !== path || digest(await readFile(path)) !== expected) return null;
    }
    return { lock, spec };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function compilePlaneWorkflow({
  source,
  profile,
  output,
  load,
  validatePackage,
  signal
}) {
  const match = await recognizePlaneWorkflow(source);
  if (!match) throw Error('Plane source does not match the supported native form version');
  const { lock, spec } = match;
  await mkdir(dirname(output), { recursive: true });
  const staging = await mkdtemp(join(dirname(output), '.plane-workflow-'));
  try {
    const catalog = {
      schema: spec.schema,
      siteVersion: spec.siteVersion,
      operation: spec.operation
    };
    const layout = bundleLayout(profile, true, catalog);
    const json = async (file, value) => {
      await mkdir(dirname(join(staging, file)), { recursive: true });
      await writeFile(join(staging, file), JSON.stringify(value, null, 2) + '\n');
    };
    for (const [file, value] of Object.entries(layout)) await json(file, value);
    await json('contracts/catalog.json', catalog);
    for (const [file, expected] of Object.entries(spec.runtimeFiles)) {
      signal?.throwIfAborted();
      const bytes = await load(file);
      if (digest(bytes) !== expected) throw Error('Locked Plane Runtime file changed: ' + file);
      const path = join(staging, 'runtime', file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    }
    for (const [file, target] of [
      ['plane-driver.mjs', 'runtime/plane-driver.mjs'],
      ['plane-plugin.mjs', 'index.mjs'],
      ['plane-transport.mjs', 'runtime/mcp.mjs'],
      ['PLANE-SKILL.md', 'skills/use-compiled-plugin/SKILL.md']
    ]) {
      await mkdir(dirname(join(staging, target)), { recursive: true });
      await copyFile(new URL('./engine/' + file, import.meta.url), join(staging, target));
    }
    const tools = [spec.operation];
    const coverage = {
      site: 'Plane CE',
      version: spec.siteVersion,
      steps: ['project', 'issue', 'cycle']
    };
    await json('provenance.json', {
      schema: spec.schema,
      profile,
      runtimeCommit: lock.runtime.commit,
      sourceHashes: spec.sourceFiles,
      coverage,
      exports: tools
    });
    const parsed = await validatePackage({ files: await packageFiles(staging) });
    await rename(staging, output);
    return {
      packageKey: profile.key,
      artifactDigest: parsed.artifactDigest,
      tools,
      sourceHashes: spec.sourceFiles,
      features: layout['package.json'].keeco.features,
      coverage
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
