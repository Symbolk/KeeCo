import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create as createTar } from 'tar';
import { buildHostPluginTarget } from '../../packages/plugins/dist/compatibility/dsh/host-target.js';
import {
  buildDshMarketIndex,
  dshInstallSource,
  verifyDshBundleSource
} from '../../packages/imports/dist/index.js';
import {
  PackageStore,
  acquirePluginPackage,
  loadPackageProfileLayers,
  compileNativeProfile,
  preparePackageRuntime
} from '../../packages/harness/dist/index.js';
import { runPackageProcess } from '../../packages/harness/dist/package-process.js';
import { Context } from '@keeco/cordis';
import { SystemPrompt } from '@keeco/harness/runtime/context';
import { ToolRuntime } from '@keeco/harness/runtime/tools';

const configPath = process.argv[process.argv.indexOf('--config') + 1];
if (!process.argv.includes('--config') || !configPath)
  throw new Error('Pass --config with explicit isolated runtimeRoot and dshRoot');
const config = JSON.parse(await readFile(resolve(configPath), 'utf8'));
const workspace = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const dshRoot = await realpath(config.dshRoot);
assert(
  !dshRoot.startsWith(workspace + sep),
  'DSH acceptance host must be outside the KeeCo workspace'
);
assert.equal(
  JSON.parse(await readFile(join(dshRoot, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8'))
    .version,
  '0.2.2-rc.3'
);
await mkdir(resolve(config.runtimeRoot), { recursive: true });
const runRoot = await mkdtemp(join(resolve(config.runtimeRoot), 'interop-'));
const dshRun = await mkdtemp(join(dshRoot, 'interop-'));
const sourceName = '@keeco-acceptance/native-tool';
const targetName = '@keeco-acceptance/dsh-tool';
const sourceFiles = [
  {
    path: 'package.json',
    content: Buffer.from(
      JSON.stringify({
        name: sourceName,
        version: '1.0.0',
        type: 'module',
        exports: './index.js',
        peerDependencies: { '@keeco/cordis': '0.1.0', '@keeco/harness': '0.1.0' },
        keeco: { runtime: { schemaVersion: 1, bundle: { patch: 'cordis.patch.yml' } } }
      })
    )
  },
  {
    path: 'cordis.patch.yml',
    content: Buffer.from(JSON.stringify([{ insert: [{ id: 'interop-tool', name: sourceName }] }]))
  },
  {
    path: 'index.js',
    content: Buffer.from(`import { defineTool } from '@keeco/harness/runtime/tools';
export const inject = ['tools'];
export function apply(ctx) { ctx.tools.register(defineTool({
  name: 'interop_double', description: 'Double a number', parameters: { value: { type: 'number' } },
  output: { schema: { type: 'number' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
  execute: async ({ value }, exec) => { exec.signal.throwIfAborted(); return value * 2; }
})); }
`)
  }
];
const target = buildHostPluginTarget({
  files: sourceFiles,
  target: 'dsh',
  name: targetName,
  version: '1.0.0'
});
assert.deepEqual(target.findings, []);
const targetManifest = JSON.parse(
  Buffer.from(target.files.find((file) => file.path === 'package.json').content).toString()
);
const tarRoot = join(runRoot, 'tar');
await mkdir(join(tarRoot, 'package'), { recursive: true });
for (const file of target.files) await writeFile(join(tarRoot, 'package', file.path), file.content);
const chunks = [];
for await (const chunk of createTar({ cwd: tarRoot, gzip: true }, ['package']))
  chunks.push(Buffer.from(chunk));
const archive = Buffer.concat(chunks);
let origin;
let index;
const server = createServer((request, response) => {
  const path = decodeURIComponent((request.url ?? '').split('?')[0]);
  if (path === '/index.json')
    return response.setHeader('content-type', 'application/json').end(JSON.stringify(index));
  if (path === '/target.tgz') return response.end(archive);
  if (path === '/' + targetName || path === '/' + targetName + '/1.0.0') {
    const version = {
      ...targetManifest,
      dist: {
        tarball: origin + '/target.tgz',
        integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64')
      }
    };
    response.setHeader('content-type', 'application/json');
    return response.end(
      JSON.stringify(
        path.endsWith('/1.0.0')
          ? version
          : {
              name: targetName,
              'dist-tags': { latest: '1.0.0' },
              versions: { '1.0.0': version }
            }
      )
    );
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
origin = `http://127.0.0.1:${server.address().port}`;
index = buildDshMarketIndex({
  title: 'KeeCo interoperability acceptance',
  indexUrl: origin + '/index.json',
  releases: [
    {
      manifest: targetManifest,
      source: { type: 'npm', registry: origin },
      publishTimestamp: Math.floor(Date.now() / 1000)
    }
  ]
});
const report = {
  dshVersion: '0.2.2-rc.3',
  adapterVersion: target.adapterVersion,
  sourceDigest: target.sourceDigest,
  targetDigest: target.targetDigest,
  hostInbound: false,
  hostOutbound: false,
  client: 'pending'
};
try {
  const store = new PackageStore(join(runRoot, 'source-store'));
  const acquired = await acquirePluginPackage(dshInstallSource(index.plugins[0], '1.0.0'), {
    store,
    temporaryRoot: join(runRoot, 'fetch'),
    authorizeUrl: (url) => url.origin === origin,
    approval: {
      kind: 'approved-archive',
      approvedBy: 'isolated-acceptance',
      approvedAt: new Date().toISOString()
    }
  });
  verifyDshBundleSource(
    dshInstallSource(index.plugins[0], '1.0.0'),
    JSON.parse(await readFile(join(acquired.root.directory, 'package.json'), 'utf8'))
  );
  const inbound = buildHostPluginTarget({
    files: await Promise.all(
      target.files.map(async (file) => ({
        path: file.path,
        content: await readFile(join(acquired.root.directory, file.path))
      }))
    ),
    target: 'keeco',
    name: '@keeco-acceptance/imported-tool',
    version: '1.0.0'
  });
  assert.deepEqual(inbound.findings, []);
  const installed = await store.install(
    {
      name: '@keeco-acceptance/imported-tool',
      version: '1.0.0',
      source: 'approved-archive',
      approval: {
        kind: 'approved-archive',
        approvedBy: 'isolated-acceptance',
        approvedAt: new Date().toISOString()
      },
      dependencies: {}
    },
    {
      entries: (async function* () {
        for (const file of inbound.files)
          yield {
            path: file.path,
            kind: 'file',
            bytes: file.content,
            size: file.content.byteLength
          };
      })()
    }
  );
  const runtime = await preparePackageRuntime({
    store,
    roots: [installed.descriptor],
    runtimeRoot: join(runRoot, 'runtime'),
    hostPeers: ['cordis', 'harness'].map((name) => ({
      name: '@keeco/' + name,
      version: '0.1.0',
      directory: join(workspace, 'packages', name)
    }))
  });
  const context = new Context();
  try {
    await context.plugin(SystemPrompt, { includeHarnessIdentity: false });
    await context.plugin(ToolRuntime);
    context.provide('approval', {
      check: async (execution) =>
        execution.name === 'interop_double'
          ? { kind: 'allow' }
          : { kind: 'deny', reason: 'outside acceptance grant' },
      request: async () => 'unavailable'
    });
    const compiled = await compileNativeProfile(
      await loadPackageProfileLayers(installed, [installed]),
      {
        resolveModule: (entry) => runtime.resolver.canResolve(entry.name)
      }
    );
    assert.deepEqual(compiled.diagnostics, []);
    const fibers = [];
    for (const entry of compiled.entries)
      fibers.push(await context.plugin(await runtime.resolver.import(entry.name), entry.config));
    const result = await context.tools.execute({
      name: 'interop_double',
      arguments: { value: 21 },
      callId: 'inbound',
      signal: new AbortController().signal
    });
    assert.equal(result.isError, false);
    assert.deepEqual(result.content, [{ type: 'text', text: '42' }]);
    for (const fiber of fibers.reverse()) await fiber.dispose();
    assert.equal(context.tools.get('interop_double'), undefined);
    report.hostInbound = true;
  } finally {
    await context.fiber.dispose();
    await runtime.dispose();
  }

  const child = `import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index';
import { boot, loadProfileDirectory, composeEntries } from '@deepseek-ai/dsh-app-boot';
const root = ${JSON.stringify(dshRoot)}, run = ${JSON.stringify(dshRun)}, url = ${JSON.stringify(origin + '/index.json')};
const index = parseMarketIndex(await (await fetch(url)).json(), url);
const selected = index.plugins[0], target = marketInstallTarget(selected.name, selected.versions[0]);
const home = join(run, 'home'), profile = join(home, 'profiles', 'interop');
await mkdir(profile, { recursive: true });
await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'interop-profile', private: true, dsh: { profile: { bundles: [] } } }));
await writeFile(join(profile, 'pnpm-workspace.yaml'), 'autoInstallPeers: false\\nstrictPeerDependencies: false\\nminimumReleaseAge: 0\\n');
const cli = join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
await promisify(execFile)(process.execPath, [cli, 'plugin', '--profile', 'interop', 'add', target.spec, '--registry', target.registry, '--ignore-scripts', '--config.auto-install-peers=false'], {
  cwd: run, timeout: 120000, maxBuffer: 4*1024*1024,
  env: { ...process.env, DSH_HOME: home, PATH: join(root, 'node_modules/.bin') + ':' + process.env.PATH }
});
const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'));
assert(manifest.dsh.profile.bundles.includes(selected.name));
const loaded = loadProfileDirectory('interop', profile, join(root, 'node_modules/@deepseek-ai/dsh/package.json'));
assert.equal(loaded.skippedBundles.length, 0);
const entries = [
  { id: 'prompt', name: import.meta.resolve('@deepseek-ai/dsh-system-prompt') },
  { id: 'tools', name: import.meta.resolve('@deepseek-ai/dsh-tools') },
  { id: 'executor', name: import.meta.resolve('@deepseek-ai/dsh-tool-executor-native') },
  ...composeEntries(loaded.layers.map((layer) => layer.patches))
];
const configuration = join(profile, 'acceptance.json');
await writeFile(configuration, JSON.stringify(entries));
const ctx = await boot('interop', configuration);
try {
  const result = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: 'outbound', name: 'interop_double', arguments: '{"value":21}' }], signal: new AbortController().signal });
  assert.equal(result.results[0].result.isError, false);
  assert.deepEqual(result.results[0].result.content, [{ type: 'text', text: '42' }]);
} finally { await ctx.fiber.dispose(); }
assert.equal(ctx.registry.size, 0);
process.stdout.write(JSON.stringify({ installed: selected.name, hostOutbound: true }));
`;
  const childPath = join(dshRun, 'acceptance.mjs');
  await writeFile(childPath, child);
  const diagnostics = [];
  const output = await runPackageProcess(process.execPath, [childPath], {
    cwd: dshRun,
    env: process.env,
    timeoutMs: 180_000,
    maxBytes: 4 * 1024 * 1024,
    onDiagnostic: (bytes) => diagnostics.push(bytes)
  }).catch(async (error) => {
    const path = join(runRoot, 'dsh-diagnostic.log');
    await writeFile(path, Buffer.concat(diagnostics));
    throw new Error(`DSH host acceptance failed; diagnostic: ${path}`, { cause: error });
  });
  assert(output.toString().includes('"hostOutbound":true'));
  report.hostOutbound = true;
  await writeFile(join(runRoot, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(
    JSON.stringify({ ...report, reportPath: join(runRoot, 'report.json') }, null, 2) + '\n'
  );
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (!config.keepDshProfile) await rm(dshRun, { recursive: true, force: true });
}
