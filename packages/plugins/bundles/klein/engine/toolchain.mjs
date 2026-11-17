import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rename, rm, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const run = promisify(execFile);
async function fetchCheckout(upstream, root, exec, signal, checkout) {
  const location = new URL(upstream.repository);
  const urls = [
    location.href,
    'git@' + location.hostname + ':' + location.pathname.slice(1) + '.git'
  ];
  for (const [index, url] of urls.entries()) {
    const staging = await mkdtemp(join(dirname(root), '.checkout-'));
    try {
      await exec('git', ['clone', '--filter=blob:none', '--no-checkout', url, staging]);
      if (checkout) await exec('git', ['checkout', '--detach', upstream.commit], staging);
      try {
        await rename(staging, root);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        // Another host completed this checkout. The caller verifies the pinned object.
        await access(join(root, '.git'));
      }
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (index === urls.length - 1) throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

const preparing = new Map();
export async function ensureToolchain(configuration, signal, web = false, plane = false) {
  const key = JSON.stringify([configuration, web, plane]);
  if (preparing.has(key)) return preparing.get(key);
  const pending = (async () => {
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
    const runtimeRoot =
      configuration.runtimeRoot ??
      join(dirname(configuration.compilerRoot), 'runtime-' + lock.runtime.commit);
    async function loadRuntimeFile(file) {
      await mkdir(dirname(runtimeRoot), { recursive: true });
      try {
        await access(join(runtimeRoot, '.git'));
      } catch {
        await fetchCheckout(lock.runtime, runtimeRoot, exec, signal, false);
      }
      return (await exec('git', ['show', lock.runtime.commit + ':' + file], runtimeRoot)).stdout;
    }
    if (plane)
      return {
        load: (file) => {
          if (!Object.hasOwn(lock.planeWorkflow.runtimeFiles, file))
            throw Error('Unknown Plane Runtime file');
          return loadRuntimeFile('demo/runtime/' + file);
        }
      };
    const compiler = web ? lock.webCompiler : lock.compiler;
    const patch = fileURLToPath(
      new URL(
        '../compiler/patches/' + (compiler.patch ?? 'compiler-service-classes.patch'),
        import.meta.url
      )
    );
    const patchBytes = await readFile(patch, 'utf8');
    const root = web
      ? (configuration.webCompilerRoot ??
        join(
          dirname(configuration.compilerRoot),
          'ui-' +
            compiler.commit +
            '-' +
            createHash('sha256').update(patchBytes).digest('hex').slice(0, 12)
        ))
      : configuration.compilerRoot;
    await mkdir(dirname(root), { recursive: true });
    try {
      await access(join(root, '.git'));
    } catch {
      await fetchCheckout(compiler, root, exec, signal, true);
    }
    if ((await exec('git', ['rev-parse', 'HEAD'], root)).stdout.trim() !== compiler.commit)
      throw Error('Klein compiler revision mismatch');
    const diff = (await exec('git', ['diff', '--no-ext-diff', '--binary', 'HEAD'], root)).stdout;
    if (!diff) await exec('git', ['apply', patch], root);
    else if (diff !== patchBytes) throw Error('Compiler compatibility patch changed');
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
    if (!python) {
      try {
        python = (
          await exec('uv', ['python', 'find', '--no-project', '--no-python-downloads', '>=3.11'])
        ).stdout.trim();
      } catch {
        signal?.throwIfAborted();
        throw Error('Klein requires an installed Python 3.11+ on the compiling desktop');
      }
    }
    await exec(python, ['-c', 'import sys; assert sys.version_info >= (3,11)']);
    const loadRuntime = () => loadRuntimeFile(web ? lock.webRuntime.entry : lock.runtime.entry);
    return { compilerRoot: root, python, loadRuntime };
  })();
  preparing.set(key, pending);
  try {
    return await pending;
  } finally {
    preparing.delete(key);
  }
}
