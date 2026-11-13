import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile);
let pending;
export async function ensureToolchain(configuration, signal) {
  if (pending) return pending;
  pending = (async () => {
    const lock = JSON.parse(
      await readFile(new URL('../compiler/upstream.lock.json', import.meta.url), 'utf8')
    );
    const env = {
      PATH: configuration.path ?? process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      GIT_TERMINAL_PROMPT: '0'
    };
    const exec = (file, args, cwd) =>
      run(file, args, { cwd, env, signal, timeout: 180000, maxBuffer: 2 * 1024 * 1024 });
    const roots = {
      compilerRoot: configuration.compilerRoot,
      runtimeRoot: configuration.runtimeRoot
    };
    for (const [name, key] of [
      ['compiler', 'compilerRoot'],
      ['runtime', 'runtimeRoot']
    ]) {
      const root = roots[key];
      await mkdir(dirname(root), { recursive: true });
      try {
        await access(join(root, '.git'));
      } catch {
        await exec('git', [
          'clone',
          '--filter=blob:none',
          '--no-checkout',
          lock[name].repository,
          root
        ]);
        await exec('git', ['checkout', '--detach', lock[name].commit], root);
      }
      if ((await exec('git', ['rev-parse', 'HEAD'], root)).stdout.trim() !== lock[name].commit)
        throw Error('Klein toolchain revision mismatch');
    }
    const patch = fileURLToPath(
      new URL('../compiler/patches/compiler-service-classes.patch', import.meta.url)
    );
    const diff = (
      await exec('git', ['diff', '--no-ext-diff', '--binary', 'HEAD'], roots.compilerRoot)
    ).stdout;
    if (!diff) await exec('git', ['apply', patch], roots.compilerRoot);
    else if (diff !== (await readFile(patch, 'utf8')))
      throw Error('Compiler compatibility patch changed');
    for (const root of [join(roots.compilerRoot, 'analyzer'), roots.runtimeRoot]) {
      try {
        await access(join(root, 'node_modules'));
      } catch {
        await exec('npm', ['ci', '--ignore-scripts'], root);
      }
    }
    let python = configuration.python;
    if (!python)
      for (const candidate of ['python3.12', 'python3.11', 'python3.13', 'python3']) {
        try {
          await exec(candidate, ['-c', 'import sys; assert sys.version_info >= (3,11)']);
          python = candidate;
          break;
        } catch {
          /* Try an installed supported interpreter. */
        }
      }
    if (!python) throw Error('Klein requires Python 3.11+ on this desktop');
    await exec(python, ['-c', 'import sys; assert sys.version_info >= (3,11)']);
    return { ...roots, python };
  })();
  try {
    return await pending;
  } catch (error) {
    pending = undefined;
    throw error;
  }
}
