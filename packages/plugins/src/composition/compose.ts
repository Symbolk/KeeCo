import type { CompositionEntry } from './profiles/index.js';

export interface CompositionPatch {
  readonly id?: string;
  readonly name?: string;
  readonly insert?: readonly CompositionEntry[];
  readonly disabled?: boolean | null | undefined;
  /** Replace the complete config; never merge permission arrays. */
  readonly config?: unknown;
  readonly isolate?: Readonly<Record<string, true | string>> | undefined;
}

const fields = new Set(['id', 'name', 'insert', 'disabled', 'config', 'isolate']);

function validateEntry(entry: CompositionEntry): void {
  if (typeof entry.id !== 'string' || entry.id === '')
    throw new Error('Composition entry requires an id');
  if (entry.id.includes(':') || Object.hasOwn(Object.prototype, entry.id))
    throw new Error(`Composition entry ${entry.id} is not a local Loader instance id`);
  if (typeof entry.name !== 'string' || entry.name === '')
    throw new Error(`Composition entry ${entry.id} requires a package name`);
  if (entry.name.startsWith('cordis:'))
    throw new Error(`Composition entry ${entry.id} cannot use a cordis: name`);
  if (entry.disabled !== undefined && typeof entry.disabled !== 'boolean')
    throw new Error(`Composition entry ${entry.id} requires a boolean disabled flag`);
  if (entry.isolate !== undefined) {
    if (!entry.isolate || typeof entry.isolate !== 'object' || Array.isArray(entry.isolate))
      throw new Error(`Composition entry ${entry.id} requires an isolation map`);
    for (const [key, value] of Object.entries(entry.isolate)) {
      if (!key || !(value === true || (typeof value === 'string' && value.length > 0)))
        throw new Error(`Composition entry ${entry.id} has invalid service isolation`);
    }
  }
  for (const key of Object.keys(entry)) {
    if (!['id', 'name', 'config', 'disabled', 'isolate'].includes(key))
      throw new Error(`Unsupported composition entry field ${key}`);
  }
}

/** Data-only overlays; loading, dependency injection and effects belong to Cordis. */
export function composeProfile(
  base: readonly CompositionEntry[],
  patches: readonly CompositionPatch[]
): CompositionEntry[] {
  const entries = structuredClone([...base]);
  const byId = new Map<string, number>();
  const append = (entry: CompositionEntry, index: number): void => {
    validateEntry(entry);
    if (byId.has(entry.id)) throw new Error(`Duplicate composition id ${entry.id}`);
    byId.set(entry.id, index);
  };
  entries.forEach(append);
  for (const patch of patches) {
    for (const key of Object.keys(patch)) {
      if (!fields.has(key)) throw new Error(`Composition patch refused: unsupported field ${key}`);
    }
    if (patch.insert !== undefined) {
      if (Object.keys(patch).some((key) => key !== 'insert'))
        throw new Error('Composition patch refused: insert must be a root-only patch');
      for (const entry of structuredClone([...patch.insert])) {
        append(entry, entries.length);
        entries.push(entry);
      }
      continue;
    }
    const index = patch.id ? byId.get(patch.id) : undefined;
    if (index === undefined)
      throw new Error(`Composition patch refused: entry ${patch.id ?? '(missing id)'} not found`);
    const old = entries[index]!;
    const next: CompositionEntry = {
      ...old,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...('config' in patch ? { config: structuredClone(patch.config) } : {}),
      ...(patch.isolate !== undefined ? { isolate: structuredClone(patch.isolate) } : {}),
      ...(patch.disabled !== undefined ? { disabled: patch.disabled ?? false } : {})
    };
    validateEntry(next);
    entries[index] = next;
  }
  return entries;
}
