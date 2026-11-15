import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rename, rm, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile);
async function fetchCompiler(compiler, root, exec, signal) {
  const location = new URL(compiler.repository);
  const urls = [
    location.href,
    'git@' + location.hostname + ':' + location.pathname.slice(1) + '.git'
  ];
  for (const [index, url] of urls.entries()) {
    const staging = await mkdtemp(join(dirname(root), '.compiler-'));
    try {
      await exec('git', ['clone', '--filter=blob:none', '--no-checkout', url, staging]);
      await exec('git', ['checkout', '--detach', compiler.commit], staging);
      await rename(staging, root);
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (index === urls.length - 1) throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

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
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: 'ssh -o BatchMode=yes'
    };
    const exec = (file, args, cwd) =>
      run(file, args, { cwd, env, signal, timeout: 180000, maxBuffer: 2 * 1024 * 1024 });
    const root = configuration.compilerRoot;
    await mkdir(dirname(root), { recursive: true });
    try {
      await access(join(root, '.git'));
    } catch {
      await fetchCompiler(lock.compiler, root, exec, signal);
    }
    if ((await exec('git', ['rev-parse', 'HEAD'], root)).stdout.trim() !== lock.compiler.commit)
      throw Error('Klein compiler revision mismatch');
    const patch = fileURLToPath(
      new URL('../compiler/patches/compiler-service-classes.patch', import.meta.url)
    );
    const diff = (await exec('git', ['diff', '--no-ext-diff', '--binary', 'HEAD'], root)).stdout;
    if (!diff) await exec('git', ['apply', patch], root);
    else if (diff !== (await readFile(patch, 'utf8')))
      throw Error('Compiler compatibility patch changed');
    const analyzer = join(root, 'analyzer');
    try {
      await access(join(analyzer, 'node_modules'));
    } catch {
      await exec('npm', ['ci', '--ignore-scripts'], analyzer);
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
    return { compilerRoot: root, python };
  })();
  try {
    return await pending;
  } catch (error) {
    pending = undefined;
    throw error;
  }
}
