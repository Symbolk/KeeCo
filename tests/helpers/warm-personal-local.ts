/**
 * Warm data-root template for full personal-local host tests.
 *
 * A cold boot over an empty data root must install every shipped plugin and
 * retain the builtin optimization code closure: on a quiet machine that is
 * ~49s and ~24k SQL statements before any test logic runs. A second boot over
 * the same root is ~5s because all of that is one-time.
 *
 * Tests that `mkdtemp` a fresh root therefore pay the cold cost on every run,
 * which on its own eats most of a 90s budget. This helper builds the root once
 * and caches it under the repo's git-ignored `/.cache` together with the host
 * key that sealed it, then hands each caller a private copy so tests stay
 * isolated. The cache outlives the process on purpose: a per-process temp dir
 * would rebuild the template on every `vitest` invocation.
 *
 * The template is bound to its host key: rows sealed with one key cannot be
 * opened with another (`Ciphertext did not authenticate under any keyring
 * slot`). The key travels with the template for that reason. The data root
 * itself is portable — blob keys are digest-relative and the optimization-code
 * closure materializes under the root, so copying the directory is enough.
 */

import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configSchema } from '@keeco/config';
import { startPersonalLocal, type PersonalLocalRuntime } from '../../apps/api/src/local-entry.js';

// Repo root regardless of the runner's cwd: this file lives at tests/helpers/.
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const TEMPLATE_VERSION = 'v1';

/** One in-memory key slot, reconstructed from bytes so a copied root stays openable. */
export interface WarmHostKey {
  id: string;
  state(): Promise<'available'>;
  current(): Promise<{ keyId: string; key: Uint8Array }>;
  historical(): Promise<null>;
  close(): Promise<void>;
}

function hostKeyFromBytes(key: Uint8Array, keyId: string): WarmHostKey {
  return {
    id: keyId,
    state: async () => 'available' as const,
    current: async () => ({ keyId, key: new Uint8Array(key) }),
    historical: async () => null,
    close: async () => {}
  };
}

// Cache under the repo's git-ignored `/.cache` so a template survives across
// separate `vitest` invocations (each is its own process). `os.tmpdir` would be
// per-container and rebuilt on every run, which defeats the whole point.
function templateLocation(name: string) {
  const base = resolve(REPO_ROOT, '.cache', `keeco-warm-template-${TEMPLATE_VERSION}-${name}`);
  return {
    root: base,
    keyFile: `${base}.key`,
    readyFile: `${base}.ready`
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readTemplateKey(keyFile: string): Promise<WarmHostKey> {
  const raw = JSON.parse(await readFile(keyFile, 'utf8')) as { keyId: string; key: string };
  return hostKeyFromBytes(Buffer.from(raw.key, 'base64'), raw.keyId);
}

/** Serialized per template name so concurrent test files build it exactly once. */
const builds = new Map<string, Promise<WarmHostKey>>();

async function buildTemplate(name: string): Promise<WarmHostKey> {
  const location = templateLocation(name);
  const keyBytes = randomBytes(32);
  const keyId = createHash('sha256').update(keyBytes).digest('hex').slice(0, 16);
  const key = hostKeyFromBytes(keyBytes, keyId);
  const source = await mkdtemp(join(tmpdir(), `keeco-warm-build-${name}-`));
  const host = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'warm_template'
      },
      personal: { dataRoot: join(source, 'data') },
      artifacts: { directory: join(source, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(source, 'home'),
      hostKey: key
    }
  );
  await host.close();
  await rm(location.root, { recursive: true, force: true });
  await mkdir(join(location.root, '..'), { recursive: true });
  await cp(source, location.root, { recursive: true });
  await rm(source, { recursive: true, force: true });
  await writeFile(
    location.keyFile,
    JSON.stringify({ keyId, key: Buffer.from(keyBytes).toString('base64') }),
    { mode: 0o600 }
  );
  await writeFile(location.readyFile, TEMPLATE_VERSION);
  return key;
}

async function ensureTemplate(name: string): Promise<WarmHostKey> {
  const location = templateLocation(name);
  if (await exists(location.readyFile)) {
    try {
      return await readTemplateKey(location.keyFile);
    } catch {
      // A half-written template (e.g. an interrupted earlier run) is rebuilt.
      await rm(location.root, { recursive: true, force: true });
      await rm(location.readyFile, { force: true });
      await rm(location.keyFile, { force: true });
    }
  }
  let pending = builds.get(name);
  if (!pending) {
    pending = buildTemplate(name).finally(() => builds.delete(name));
    builds.set(name, pending);
  }
  return pending;
}

export interface WarmPersonalLocal {
  root: string;
  host: PersonalLocalRuntime;
  cleanup(): Promise<void>;
}

/**
 * Copy a warmed data root into a fresh temp directory and boot it with the
 * template's host key. The first call in a process pays the cold-build cost;
 * every later call is a ~5s warm boot over a private copy.
 *
 * `name` lets suites that need different preinstalled plugins keep separate
 * templates; most callers can share the default.
 */
export async function openWarmPersonalLocal(
  name = 'default',
  options: { cookieName?: string } = {}
): Promise<WarmPersonalLocal> {
  const key = await ensureTemplate(name);
  const location = templateLocation(name);
  const root = await mkdtemp(join(tmpdir(), `keeco-warm-open-${name}-`));
  await rm(root, { recursive: true, force: true });
  await cp(location.root, root, { recursive: true });
  const host = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: options.cookieName ?? 'isolated_declarations'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: key
    }
  );
  return {
    root,
    host,
    async cleanup() {
      await host.close().catch(() => undefined);
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}
