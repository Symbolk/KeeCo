import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, cp, copyFile, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { sealUpstream } from './toolchain.mjs';
export { sealUpstream } from './toolchain.mjs';
import { readApplicationPackage } from '../../scripts/read-application-package.mjs';

const home = import.meta.dirname;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function run(command, args, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, COREPACK_ENABLE_PROJECT_SPEC: '0' }
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(Error(`${command} failed (${code})`))
    );
  });
}

async function main() {
  const [outputArg, localRepository] = process.argv.slice(2);
  if (!outputArg)
    throw Error(
      'Usage: node integrations/appweave/prepare.mjs PRIVATE_OUTPUT [LOCAL_UPSTREAM_REPOSITORY]'
    );
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Node 24 is required');
  const output = resolve(outputArg);
  const lock = JSON.parse(await readFile(join(home, 'upstream.lock.json')));
  await mkdir(output, { recursive: true, mode: 0o700 });
  const upstream = join(output, 'upstream');
  // Clone a fresh, fixed checkout; never mutate an operator repository.
  await run(
    'git',
    [
      'clone',
      '--no-checkout',
      localRepository ? resolve(localRepository) : lock.repository,
      upstream
    ],
    output
  );
  await run('git', ['checkout', '--detach', lock.commit], upstream);
  for (const patch of lock.patches) await run('git', ['apply', join(home, patch)], upstream);
  for (const directory of [
    upstream,
    join(upstream, 'context-model'),
    join(upstream, 'tracer-webapp')
  ])
    await run(
      'corepack',
      ['pnpm@12.18.0', 'install', '--frozen-lockfile', '--ignore-scripts', '--pm-on-fail=ignore'],
      directory
    );
  await run(
    'corepack',
    ['pnpm@12.18.0', '--pm-on-fail=ignore', 'exec', 'tsc', '-p', 'tsconfig.json'],
    join(upstream, 'contracts')
  );
  const upstreamSeal = await sealUpstream(upstream, lock.commit);
  await writeFile(join(upstream, 'keeco-installation.json'), JSON.stringify({ upstreamSeal }), {
    mode: 0o600,
    flag: 'wx'
  });
  // Bundled host entry still imports KeeCo's installed shared packages.
  await symlink(resolve(home, '../../node_modules'), join(output, 'node_modules'), 'dir');
  const { files } = await readApplicationPackage(join(home, 'app'));
  await writeFile(
    join(output, 'application-package.json'),
    JSON.stringify({
      files: files.map((file) => ({ path: file.path, base64: file.bytes.toString('base64') }))
    }),
    { mode: 0o600 }
  );
  const engineDirectory = join(output, 'engine');
  for (const directory of ['engine', 'runtime', 'patches'])
    await cp(join(home, directory), join(output, directory), { recursive: true });
  for (const name of ['toolchain.mjs', 'upstream.lock.json'])
    await copyFile(join(home, name), join(output, name));
  const entry = join(engineDirectory, 'host-adapter.mjs');
  const hash = sha256(await readFile(entry));
  const configuration = { upstreamRoot: upstream, upstreamSeal };
  const executables = ['engine', 'browser'].map((component) => ({
    id: `appweave-${component}`,
    entry: process.execPath,
    args: [join(engineDirectory, 'server.mjs'), component],
    hostAdapter: {
      entry,
      sha256: hash,
      configuration,
      resources: component === 'browser' ? 'browser' : 'host',
      timeoutMs: 180000,
      capabilities: component === 'engine' ? ['artifacts.write', 'applications.install'] : []
    }
  }));
  await writeFile(
    join(output, 'operator-registration.json'),
    JSON.stringify({ mcp: { executables } }, null, 2),
    { mode: 0o600 }
  );
  console.log(`Prepared: ${join(output, 'operator-registration.json')}`);
  console.log(
    'KeeCo ships and connects the App automatically. This private output also supports explicit test hosts through appweaveToolchain.'
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
