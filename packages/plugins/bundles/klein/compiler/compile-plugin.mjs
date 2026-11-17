import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  copyFile,
  rename,
  rm,
  lstat,
  readdir
} from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { bundleLayout } from './bundle-layout.mjs';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function revision(root) {
  return (await run('git', ['-C', root, 'rev-parse', 'HEAD'])).stdout.trim();
}
export async function analyzeProject({ source, compiler, python, path, options, output, signal }) {
  return new Promise((done, fail) => {
    const child = execFile(
      python,
      [join(here, 'engine/extract.py')],
      {
        timeout: 180000,
        signal,
        maxBuffer: 8 * 1024 * 1024,
        env: { PATH: path ?? process.env.PATH ?? '', PYTHONDONTWRITEBYTECODE: '1' }
      },
      (error, stdout) => {
        if (error) return fail(error);
        try {
          done(JSON.parse(stdout));
        } catch (cause) {
          fail(cause);
        }
      }
    );
    child.stdin.end(JSON.stringify({ source, compiler, options, output }) + '\n');
  });
}

export async function compilePlugin({
  source,
  compiler,
  python,
  path,
  profile,
  options,
  runtime,
  output,
  validatePackage,
  signal
}) {
  source = resolve(source);
  compiler = resolve(compiler);
  output = resolve(output);
  try {
    await lstat(output);
    throw Error('Output already exists; choose a new version directory');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const lock = JSON.parse(await readFile(join(here, 'upstream.lock.json'), 'utf8'));
  const web = options.mode === 'web';
  const compilerLock = web ? lock.webCompiler : lock.compiler;
  const commits = {
    runtime: lock.runtime.commit,
    compiler: await revision(compiler)
  };
  if (commits.compiler !== compilerLock.commit)
    throw Error('Upstream checkout does not match upstream.lock.json');
  if (sha(runtime) !== (web ? lock.webRuntime.sha256 : lock.runtime.sha256))
    throw Error('Klein Runtime does not match upstream.lock.json');
  const expectedPatch = await readFile(
    join(here, 'patches', compilerLock.patch ?? 'compiler-service-classes.patch')
  );
  const actualPatch = (
    await run('git', ['-C', compiler, 'diff', '--no-ext-diff', '--binary', 'HEAD'], {
      maxBuffer: 4 * 1024 * 1024
    })
  ).stdout;
  if (actualPatch !== expectedPatch.toString())
    throw Error('Compiler patch differs from the reviewed compatibility patch');
  await mkdir(dirname(output), { recursive: true });
  const staging = await mkdtemp(join(dirname(output), '.klein-compile-'));
  try {
    const extraction = await analyzeProject({
      source,
      compiler,
      python,
      path,
      options,
      output: join(staging, 'contracts'),
      signal
    });
    // Empty source coverage is a definitive analysis result. No installable package exists.
    if (extraction.status === 'no_supported_operations') return extraction;
    const features = await writePluginBundle(staging, {
      profile,
      web,
      commits,
      extraction,
      runtime,
      compilerPatchSha256: sha(expectedPatch)
    });
    const parsed = await validatePackage({ files: await packageFiles(staging) });
    await rename(staging, output);
    return {
      directory: output,
      sourceHashes: extraction.sourceHashes,
      packageKey: parsed.packageKey,
      artifactDigest: parsed.artifactDigest,
      tools: extraction.exports,
      features,
      coverage: extraction.coverage
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
export async function writePluginBundle(
  staging,
  { profile, web = false, commits, extraction, runtime, compilerPatchSha256 }
) {
  const catalogBytes = await readFile(join(staging, 'contracts/catalog.json'));
  const layout = bundleLayout(profile, web, JSON.parse(catalogBytes.toString('utf8')));
  for (const [path, value] of Object.entries(layout))
    await writeFile(join(staging, path), JSON.stringify(value, null, 2) + '\n');
  await mkdir(join(staging, 'runtime'), { recursive: true });
  await writeFile(
    join(staging, web ? 'runtime/ui-graph.mjs' : 'runtime/catalog-executor.mjs'),
    runtime
  );
  await copyFile(
    join(here, web ? 'engine/web-plugin.mjs' : 'engine/plugin.mjs'),
    join(staging, 'index.mjs')
  );
  await mkdir(join(staging, 'skills/use-compiled-plugin'), { recursive: true });
  await copyFile(
    join(here, web ? 'engine/WEB-SKILL.md' : 'engine/SKILL.md'),
    join(staging, 'skills/use-compiled-plugin/SKILL.md')
  );
  const provenance = {
    schema: web ? 'keeco.klein-web/1' : 'keeco.klein-plugin/2',
    commits,
    compilerPatchSha256,
    catalogSha256: sha(catalogBytes),
    profile,
    coverage: extraction.coverage,
    exports: extraction.exports,
    verification: 'compiled_not_live_verified',
    runtimeMode: web ? 'klein-web-mcp' : 'klein-catalog-executor',
    runtimeSha256: sha(runtime),
    nativeWrites: 'not_published'
  };
  await writeFile(join(staging, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
  return layout['package.json'].keeco.features;
}

export async function packageFiles(root) {
  const files = [];
  let bytes = 0;
  async function visit(path, prefix = '', depth = 0) {
    if (depth > 32) throw Error('Package nesting limit');
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const name = prefix + entry.name,
        location = join(path, entry.name);
      if (entry.isSymbolicLink()) throw Error('Package symlink rejected');
      if (entry.isDirectory()) await visit(location, name + '/', depth + 1);
      else if (entry.isFile()) {
        const data = await readFile(location);
        bytes += data.length;
        if (bytes > 64 * 1024 * 1024 || files.length >= 4096) throw Error('Package size limit');
        files.push({ path: name, contentBase64: data.toString('base64') });
      } else throw Error('Package must contain regular files');
    }
  }
  await visit(root);
  return files;
}
