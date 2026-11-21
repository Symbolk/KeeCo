import {
  pluginDeclarationSchema,
  type PluginDeclaration,
  type PluginPackageMetadata
} from '@keeco/contracts';
import {
  applyEntryPatches,
  entryListSchema,
  type PatchOptions
} from '@keeco/cordis-plugin-include/portable';
import { cloneLoaderConfig, type EntryOptions } from '@keeco/cordis-plugin-loader/config-data';
import * as yaml from 'js-yaml';

/** A Cordis list can contain one KeeCo metadata row alongside its native assembly rows. */
export function parseBundlePatch(text: string, path: string, expressionsAllowed: boolean) {
  let value: unknown;
  try {
    value = yaml.load(text, { schema: entryListSchema });
  } catch (cause) {
    throw new Error(`invalid patch document ${path}: ${String(cause)}`, { cause });
  }
  if (value == null) value = [];
  if (!Array.isArray(value)) throw new Error(`patch document ${path} must be a top-level list`);
  const patches: PatchOptions[] = [];
  let declaration: PluginDeclaration | undefined;
  let nodes = 0;
  for (const row of value) {
    const metadata = row && typeof row === 'object' && Object.hasOwn(row, 'keeco');
    inspect(row, !metadata && expressionsAllowed);
    if (metadata) {
      if (declaration || Object.keys(row).length !== 1)
        throw Error(`Expected a single standalone keeco declaration in ${path}`);
      declaration = pluginDeclarationSchema.parse(row.keeco);
    } else {
      patches.push(row);
    }
  }
  return { patches: cloneLoaderConfig(patches), declaration };

  // Bound expanded YAML before cloning a shared alias or validating a recursive Schema.
  function inspect(root: unknown, allowExpressions: boolean) {
    const walk = (item: unknown, depth: number) => {
      if (++nodes > 250_000 || depth > 128)
        throw Error(`Patch structure exceeds limits in ${path}`);
      if (!item || typeof item !== 'object') return;
      if (!allowExpressions && Object.hasOwn(item, '__jsExpr'))
        throw Error(
          `executable config expression in ${path}: not allowed outside approved deployment config`
        );
      for (const child of Object.values(item)) walk(child, depth + 1);
    };
    walk(root, 0);
  }
}

export function mergeBundleDeclaration(
  existing: PluginDeclaration | undefined,
  next: PluginDeclaration | undefined
) {
  if (existing && next)
    throw Error('A Bundle must have only one plugin declaration across its patch files');
  return next ?? existing;
}

/** Resolve the release contract exclusively from the immutable files selected by the package. */
export function readBundleDeclaration(
  metadata: PluginPackageMetadata,
  read: (path: string) => Uint8Array | undefined
): PluginDeclaration | undefined {
  let declaration: PluginDeclaration | undefined;
  const patches: PatchOptions[] = [];
  for (const path of metadata.runtime?.bundle?.patch ?? []) {
    const content = read(path);
    if (!content) throw Error(`Bundle patch is missing: ${path}`);
    if (content.byteLength > 2 * 1024 * 1024) throw Error(`Bundle patch exceeds 2 MiB: ${path}`);
    const parsed = parseBundlePatch(
      new TextDecoder('utf-8', { fatal: true }).decode(content),
      path,
      false
    );
    patches.push(...parsed.patches);
    declaration = mergeBundleDeclaration(declaration, parsed.declaration);
  }
  if (declaration?.specVersion === '1.1') {
    const ids = new Set<string>();
    const collect = (rows: EntryOptions[]) => {
      for (const row of rows) {
        if (row.group && Array.isArray(row.config)) collect(row.config);
        else {
          if (!row.id || ids.has(row.id)) throw Error('Expected unique explicit Cordis entry ids');
          ids.add(row.id);
        }
      }
    };
    collect(applyEntryPatches([], patches, () => {}));
    const onlyEntry = ids.size === 1 ? [...ids][0] : undefined;
    for (const capability of declaration.capabilities) {
      capability.entry ??= onlyEntry;
      if (!capability.entry || !ids.has(capability.entry))
        throw Error('Capability must identify its owning Cordis insert: ' + capability.id);
    }
  }
  return declaration;
}
