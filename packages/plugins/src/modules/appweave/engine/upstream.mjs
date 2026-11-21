import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { digest } from './state.mjs';

/** Only the prepared, pinned installation may supply executable upstream code. */
export async function loadUpstream(configuration) {
  if (!configuration.upstreamRoot || !/^[a-f0-9]{64}$/.test(configuration.upstreamSeal ?? ''))
    throw Error('appweave_engine_not_prepared');
  const root = resolve(configuration.upstreamRoot);
  const sealBytes = await readFile(join(root, 'keeco-source-seal.json'));
  if (digest(sealBytes) !== configuration.upstreamSeal) throw Error('appweave_source_seal_changed');
  const seal = JSON.parse(sealBytes);
  const lock = JSON.parse(await readFile(new URL('../upstream.lock.json', import.meta.url)));
  if (seal.commit !== lock.commit) throw Error('appweave_upstream_revision_changed');
  for (const [path, hash] of Object.entries(seal.files)) {
    if (
      path.startsWith('/') ||
      path.split('/').includes('..') ||
      path.includes('\\') ||
      digest(await readFile(join(root, path))) !== hash
    )
      throw Error('appweave_upstream_bytes_changed');
  }
  const cache = new Map();
  return {
    root,
    commit: seal.commit,
    async module(path) {
      if (!seal.files[path]) throw Error('appweave_module_not_sealed');
      if (!cache.has(path)) cache.set(path, tsImport(join(root, path), import.meta.url));
      return cache.get(path);
    }
  };
}
