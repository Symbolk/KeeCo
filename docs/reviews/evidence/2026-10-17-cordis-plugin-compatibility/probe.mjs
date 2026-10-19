import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const repo = resolve(process.argv[2]);
const require = createRequire(join(repo, 'package.json'));
const { PackageStore, ModuleResolver, buildClosure, resolvePackageEntry } = await import(
  pathToFileURL(join(repo, 'packages/harness/src/packages.ts'))
);
const { Context } = require('@keeco/cordis');
const { SessionProjectionRegistry } = await import(
  pathToFileURL(join(repo, 'packages/harness/src/runtime/session.ts'))
);
const { SystemPrompt } = await import(
  pathToFileURL(join(repo, 'packages/harness/src/runtime/context.ts'))
);
const { z } = require('zod');
const base = await mkdtemp(join(tmpdir(), 'keeco-plugin-probes-'));
const results = {
  node: process.version,
  scope: 'isolated local source probes; no database, network calls or app startup',
  cases: []
};
const record = (name, result) => results.cases.push({ name, ...result });
function archive(files) {
  return {
    entries: (async function* () {
      for (const [path, text] of Object.entries(files))
        yield { path, kind: 'file', bytes: Buffer.from(text), size: Buffer.byteLength(text) };
    })()
  };
}
const store = new PackageStore(join(base, 'store'));
async function install(name, dependencies, body, extra = {}, extraManifest = {}) {
  return store.install(
    { name, version: '1.0.0', source: 'builtin', dependencies },
    archive({
      'package.json': JSON.stringify({
        name,
        version: '1.0.0',
        type: 'module',
        main: 'index.js',
        dependencies,
        ...extraManifest
      }),
      'index.js': body,
      ...extra
    })
  );
}
try {
  const leaf = await install('@audit/leaf', {}, 'export const value = 42;');
  const root = await install(
    '@audit/root',
    { '@audit/leaf': '1.0.0' },
    "import { value } from '@audit/leaf'; export default value;"
  );
  const graph = await buildClosure(store, [root.descriptor]);
  const resolver = new ModuleResolver({ mode: 'release' });
  for (const item of graph) await resolver.add(item, store.contentDir(item));
  record('control-self-contained-package', { value: (await resolver.import('@audit/leaf')).value });
  try {
    await resolver.import('@audit/root');
    record('graph-versus-node-resolution', { result: 'loaded' });
  } catch (e) {
    record('graph-versus-node-resolution', {
      closure: graph.map((p) => p.name),
      result: 'import-failed',
      error: String(e),
      cause: String(e.cause)
    });
  }

  const sugar = join(base, 'exports-sugar');
  await mkdir(sugar);
  await writeFile(
    join(sugar, 'package.json'),
    JSON.stringify({ name: '@audit/sugar', type: 'module', exports: './actual.js' })
  );
  await writeFile(join(sugar, 'actual.js'), 'export default 42;');
  try {
    record('exports-string', { result: await resolvePackageEntry(sugar) });
  } catch (e) {
    record('exports-string', { result: 'resolution-failed', error: String(e) });
  }

  const optional = await install(
    '@audit/peer',
    {},
    'export default {};',
    {},
    { peerDependencies: { '@deepseek-ai/dsh-tools': '^99.0.0' } }
  );
  try {
    const peers = await buildClosure(store, [optional.descriptor]);
    record('package-json-peer-validation', {
      result: 'closure-accepted',
      entries: peers.map((p) => p.name),
      missingPeer: '@deepseek-ai/dsh-tools@^99.0.0',
      note: 'Tests PackageStore/buildClosure only; other installation surfaces may validate their separate metadata.'
    });
  } catch (e) {
    record('package-json-peer-validation', { result: 'rejected', error: String(e) });
  }

  const nested = await install(
    '@audit/nested',
    { '@keeco/cordis': '99.0.0' },
    'export default {};',
    {
      'node_modules/@keeco/cordis/package.json': JSON.stringify({
        name: '@keeco/cordis',
        version: '99.0.0',
        type: 'module',
        main: 'index.js'
      }),
      'node_modules/@keeco/cordis/index.js': 'export const distinctKernel = true;'
    }
  );
  try {
    const graph = await buildClosure(store, [nested.descriptor]);
    record('nested-host-peer', { result: 'closure-accepted', entries: graph.map((p) => p.name) });
  } catch (e) {
    record('nested-host-peer', { result: 'rejected', error: String(e) });
  }

  const ctx = new Context();
  try {
    await ctx.plugin(SessionProjectionRegistry);
    const shape = z.null();
    const disposeProjection = ctx.sessionProjections.register({
      key: 'audit',
      stateSchema: shape,
      init: () => null,
      apply: (state) => state,
      wire: { viewSchema: shape, view: (state) => state },
      stateVersion: 1
    });
    try {
      ctx.sessionProjections.restore({}, [], 0, {}, 0);
      record('zod-projection', { result: 'accepted' });
    } catch (e) {
      record('zod-projection', { result: 'failed', error: String(e) });
    }
    disposeProjection();
    ctx.sessionProjections.register({
      key: 'audit',
      stateSchema: (value) => shape.parse(value),
      init: () => null,
      apply: (state) => state,
      wire: { viewSchema: (value) => shape.parse(value), view: (state) => state },
      stateVersion: 1
    });
    record('control-callable-projection', {
      result: ctx.sessionProjections.restore({}, [], 0, {}, 0).snapshot
    });
    await ctx.plugin(SystemPrompt);
    record('prompt-order', {
      result: { TOOL_BASH: ctx.systemPrompt.getSectionOrder('TOOL_BASH') ?? null }
    });
  } finally {
    await ctx.fiber.dispose();
  }
} finally {
  await rm(base, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
