import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sealUpstream } from '../../packages/plugins/src/modules/appweave/toolchain.mjs';
export { sealUpstream } from '../../packages/plugins/src/modules/appweave/toolchain.mjs';

const home = new URL('../../packages/plugins/src/modules/appweave/', import.meta.url);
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
  const lock = JSON.parse(await readFile(new URL('upstream.lock.json', home)));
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
  for (const patch of lock.patches)
    await run('git', ['apply', fileURLToPath(new URL(patch, home))], upstream);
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
  console.log('Prepared AppWeave toolchain:', upstream);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
