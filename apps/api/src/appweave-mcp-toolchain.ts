import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir, lstat, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { appweaveToolchainPath } from './appweave-toolchain-path.js';

/**
 * Pinned acquisition for the AppWeave MCP edition (织语 MCP 版) engine stack.
 * Same trust posture as the shipped AppWeave producer bundle's toolchain: a
 * locked upstream commit is cloned with a scrubbed environment, installed and
 * built with fixed commands, sealed file-by-file, and admitted only through an
 * atomic rename. No model-supplied paths, commands or dependency versions.
 *
 * The four engine services are the heavy part (tracer-webapp alone pulls a
 * Playwright dependency); they are therefore acquired ONCE per data root, not
 * shipped with KeeCo. `config.appweaveMcp.repoRoot` (operator-vouched tree)
 * bypasses acquisition entirely — the dev escape hatch.
 */

const run = promisify(execFile);
const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/** Internal team pin (gitee); credentials come from the operator's git setup. */
export const APPWEAVE_MCP_UPSTREAM = {
  repository: 'git@gitee.com:tlaic/appweave-mcp.git',
  commit: '8448c729ef4148f199fc048e5c44d02cc93d004e'
} as const;

/** Runtime state never participates in the seal; the seal guards executable code. */
const SEAL_SKIP = ['node_modules', '.git', 'keeco-source-seal.json', 'keeco-installation.json'];
const SEAL_SKIP_PATHS = new Set([
  // Engine outputs and workspace state created after admission.
  'outputs/',
  'logs/',
  'inputs/',
  '.appweave/',
  '.env',
  // Vite/Playwright caches.
  '.vite/',
  '.cache/'
]);

export async function sealAppWeaveMcpStack(root: string, commit: string): Promise<string> {
  const files: Record<string, string> = {};
  const visit = async (directory: string, prefix = ''): Promise<void> => {
    for (const name of (await readdir(directory)).sort()) {
      if (SEAL_SKIP.includes(name)) continue;
      const path = join(directory, name);
      const key = prefix + name;
      if (SEAL_SKIP_PATHS.has(key) || SEAL_SKIP_PATHS.has(key + '/')) continue;
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw Error('appweave_mcp_source_symlink');
      if (info.isDirectory()) await visit(path, key + '/');
      else if (info.isFile()) files[key] = sha256(await readFile(path));
    }
  };
  await visit(root);
  const bytes = JSON.stringify({ schemaVersion: 1, commit, files }, null, 2);
  await writeFile(join(root, 'keeco-source-seal.json'), bytes, { mode: 0o600 });
  return sha256(bytes);
}

/** Move a tampered admitted tree aside; returns the quarantine path. */
export async function quarantineAppWeaveMcpStack(root: string): Promise<string> {
  const quarantine = root + `.tampered-${Date.now()}`;
  await rename(root, quarantine);
  return quarantine;
}

/** Verify a sealed tree against its seal; false on any drift (never throws on
 *  drift). Trust posture: detects modification/removal of sealed files —
 *  untracked ADDITIONS and node_modules content are excluded by design. */
export async function verifyAppWeaveMcpSeal(root: string): Promise<boolean> {
  let seal: { commit: string; files: Record<string, string> };
  try {
    seal = JSON.parse(await readFile(join(root, 'keeco-source-seal.json'), 'utf8'));
  } catch {
    return false;
  }
  try {
    for (const [key, digest] of Object.entries(seal.files))
      if (sha256(await readFile(join(root, key))) !== digest) return false;
  } catch {
    return false;
  }
  return true;
}

export interface AppWeaveMcpToolchainResult {
  readonly root: string;
  readonly seal: string;
}

const pending = new Map<string, Promise<AppWeaveMcpToolchainResult>>();

/** True while an acquisition for this root is in flight (status surfaces). */
export function appweaveToolchainAcquiring(root: string): boolean {
  return pending.has(root);
}

export function ensureAppWeaveMcpToolchain(options: {
  /** Materialized stack destination (e.g. <dataRoot>/appweave-mcp/engine-stack). */
  readonly root: string;
  readonly signal?: AbortSignal;
  onDiagnostic?(event: { readonly name: string; readonly message?: string }): void;
}): Promise<AppWeaveMcpToolchainResult> {
  if (pending.has(options.root)) return pending.get(options.root)!;
  const work = runToolchain(options);
  pending.set(options.root, work);
  // The cleanup chain must not surface its own rejection.
  void work.finally(() => pending.delete(options.root)).catch(() => undefined);
  return work;
}

async function runToolchain(options: {
  readonly root: string;
  readonly signal?: AbortSignal;
  onDiagnostic?(event: { readonly name: string; readonly message?: string }): void;
}): Promise<AppWeaveMcpToolchainResult> {
  const report = (name: string, message?: string): void => {
    try {
      options.onDiagnostic?.({ name, ...(message === undefined ? {} : { message }) });
    } catch {
      // Diagnostics are observations, never authority.
    }
  };
  const receipt = join(options.root, 'keeko-installation.json');
  try {
    const stored = JSON.parse(await readFile(receipt, 'utf8')) as { upstreamSeal: string };
    if (!(await verifyAppWeaveMcpSeal(options.root))) {
      // A tampered tree is never executed; quarantine it and re-acquire the
      // pinned stack so a retry recovers without hand-deleting directories.
      report('toolchain_tampered', options.root);
      try {
        await quarantineAppWeaveMcpStack(options.root);
      } catch (error) {
        throw Error(`appweave_mcp_toolchain_tampered: ${String(error)}`, { cause: error });
      }
    } else return { root: options.root, seal: stored.upstreamSeal };
  } catch (error) {
    const message = String(error);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !message.includes('tampered'))
      throw error;
  }
  const staging = options.root + '.preparing';
  await mkdir(dirname(options.root), { recursive: true, mode: 0o700 });
  // An interrupted preparation is never admitted as executable code.
  await rm(staging, { recursive: true, force: true });
  // Platform-aware scrub: SSH key discovery and corepack/pnpm stores need
  // these on Windows (HOME is usually unset there; OpenSSH uses USERPROFILE).
  const scrubbed = (): NodeJS.ProcessEnv => {
    const env: Record<string, string> = {
      PATH: appweaveToolchainPath(),
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      GIT_TERMINAL_PROMPT: '0',
      COREPACK_ENABLE_PROJECT_SPEC: '0',
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1'
    };
    if (process.platform === 'win32')
      for (const key of [
        'SystemRoot',
        'SystemDrive',
        'ComSpec',
        'PATHEXT',
        'USERPROFILE',
        'HOMEDRIVE',
        'HOMEPATH',
        'APPDATA',
        'LOCALAPPDATA'
      ])
        if (process.env[key]) env[key] = process.env[key]!;
    return env;
  };
  // On win32 corepack ships as corepack.cmd: spawn without a shell cannot run
  // it, so route it through cmd.exe. Every argv element is a fixed constant.
  const corepackFile = process.platform === 'win32' ? 'cmd' : 'corepack';
  const corepackPrefix = process.platform === 'win32' ? ['/d', '/s', '/c', 'corepack'] : [];
  const corepack = (args: readonly string[]): readonly string[] => [...corepackPrefix, ...args];
  const exec = async (
    what: string,
    file: string,
    args: readonly string[],
    cwd: string,
    timeoutMs: number
  ): Promise<void> => {
    report(what, `${file} ${args.join(' ')}`);
    await run(file, [...args], {
      cwd,
      signal: options.signal,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      env: scrubbed()
    });
  };
  const execCorepack = (what: string, args: readonly string[], cwd: string, timeoutMs: number) =>
    exec(what, corepackFile, corepack(args), cwd, timeoutMs);
  const pnpm = [
    'pnpm@10.14.0',
    'install',
    '--no-frozen-lockfile',
    '--config.strict-dep-builds=false'
  ];
  const build = ['pnpm@10.14.0', '--pm-on-fail=ignore', 'exec', 'tsc', '-p', 'tsconfig.json'];
  try {
    await exec(
      'clone',
      'git',
      ['clone', '--no-checkout', APPWEAVE_MCP_UPSTREAM.repository, staging],
      dirname(staging),
      600_000
    );
    await exec(
      'checkout',
      'git',
      ['checkout', '--detach', APPWEAVE_MCP_UPSTREAM.commit],
      staging,
      120_000
    );
    // Four independent install domains (the project root has no package.json).
    for (const directory of [
      staging,
      join(staging, 'context-model'),
      join(staging, 'tracer-webapp')
    ])
      await execCorepack('install', pnpm, directory, 900_000);
    // Built services; tracer-webapp and build-orchestrator run from source via tsx.
    for (const directory of ['contracts', 'tracer-db', 'context-model'])
      await execCorepack('build', build, join(staging, directory), 600_000);
    await execCorepack(
      'build-tracer-webapp',
      ['pnpm@10.14.0', 'run', 'build'],
      join(staging, 'tracer-webapp'),
      900_000
    );
    // The MCP facade is a self-contained esbuild bundle.
    await execCorepack(
      'build-mcp',
      ['pnpm@10.14.0', 'run', 'build'],
      join(staging, 'appweave-mcp'),
      600_000
    );
    const seal = await sealAppWeaveMcpStack(staging, APPWEAVE_MCP_UPSTREAM.commit);
    await writeFile(
      join(staging, 'keeco-installation.json'),
      JSON.stringify({ upstreamSeal: seal }),
      {
        flag: 'wx',
        mode: 0o600
      }
    );
    await rename(staging, options.root);
    report('acquired', options.root);
    return { root: options.root, seal };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
