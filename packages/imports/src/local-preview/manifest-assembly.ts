import semver from 'semver';
import { entityIdSchema } from '@keeco/contracts/interaction/identity';
import {
  canonicalPluginContract,
  parsePluginPackageMetadata,
  parseResourceIcon,
  pluginPackagePathSchema
} from '@keeco/contracts';
import { parseAgentSpec, parseWorkflowSpec } from '@keeco/contracts/graph-definition-parser';
import { applyEntryPatches, type PatchOptions } from '@keeco/cordis-plugin-include/portable';
import type { EntryOptions } from '@keeco/cordis-plugin-loader/config-data';
import { parseBundlePatch } from '@keeco/harness/bundle-patch';
import { parseManifest, type ManifestResource, type ResourceGroup } from '@keeco/imports/manifest';
import {
  manifestContract,
  manifestPatchRows,
  manifestResourceDisplay
} from './manifest-contracts.js';
import { parseAgentSkill } from './standard/skill.js';
import { parseAgentPluginMcp, unavailableMcpPath } from './standard/mcp.js';
import { contentDigest } from './formats/bytes.js';

export type ManifestFile = { path: string; content: Uint8Array };
export { manifestResourceDisplay } from './manifest-contracts.js';
export const generatedManifestPatch = 'keeco.v1alpha1.generated.patch.json';
const kinds = {
  plugins: 'Plugin',
  agents: 'Agent',
  workflows: 'Workflow',
  skills: 'Skill',
  mcps: 'Mcp'
} as const;

/** The caller supplies installations already visible in the current authority scope. */
export interface ManifestProvider {
  installationId: string;
  packageKey: string;
  version: string;
  revisionDigest: string;
  members: readonly string[];
}

function inventory(files: readonly ManifestFile[], directories: readonly string[]) {
  const assets = new Map<string, Uint8Array>();
  function canonicalPath(path: string) {
    if (pluginPackagePathSchema.parse(path) !== path || path.split('/').includes('node_modules'))
      throw Error('Invalid package path: ' + path);
    return path;
  }
  const dirs = new Set(directories.map(canonicalPath));
  if (files.length > 4096 || dirs.size > 4096 || dirs.size !== directories.length)
    throw Error('Invalid package inventory');
  let total = 0;
  for (const { path, content } of files) {
    canonicalPath(path);
    total += content.byteLength;
    if (assets.has(path) || content.byteLength > 8 * 1024 * 1024 || total > 64 * 1024 * 1024)
      throw Error('Invalid package inventory: ' + path);
    assets.set(path, content);
    const parts = path.split('/');
    while (parts.length > 1) {
      parts.pop();
      dirs.add(parts.join('/'));
    }
  }
  for (const d of dirs) if (assets.has(d)) throw Error('File is also a directory: ' + d);
  const read = (path: string) => {
    const bytes = assets.get(path);
    if (!bytes) throw Error('Missing package file: ' + path);
    return bytes;
  };
  const text = (path: string) => new TextDecoder('utf-8', { fatal: true }).decode(read(path));
  const json = (path: string): unknown => {
    try {
      return JSON.parse(text(path));
    } catch (cause) {
      throw Error(path + ': ' + String(cause), { cause });
    }
  };
  return { assets, dirs, read, text, json };
}

function membersOf(resource: ManifestResource) {
  return Object.entries(resource.spec.contains ?? {})
    .flatMap(([group, members]) =>
      Object.keys(members).map((name) => kinds[group as ResourceGroup] + '/' + name)
    )
    .sort();
}

function usesOf(resource: ManifestResource) {
  return Object.entries(resource.spec.uses ?? {}).flatMap(([group, refs]) =>
    Object.entries(refs).map(([alias, ref]) => ({
      alias: group + '/' + alias,
      target: kinds[group as ResourceGroup] + '/' + (ref.name ?? alias),
      dependency: ref.dependency ?? null
    }))
  );
}

function resourceAsset(resource: ManifestResource, pkg: ReturnType<typeof inventory>) {
  const name = resource.spec.sourceName ?? resource.metadata.name;
  const path = resource.spec.path!;
  switch (resource.kind) {
    case 'Plugin':
      return { kind: 'Plugin' as const, contract: manifestContract(resource, pkg.json) };
    case 'Agent':
      return { kind: 'Agent' as const, path, definition: parseAgentSpec(pkg.json(path)) };
    case 'Workflow':
      return { kind: 'Workflow' as const, path, definition: parseWorkflowSpec(pkg.json(path)) };
    case 'Skill':
      if (path.split('/').at(-1) !== 'SKILL.md') throw Error('Expected a SKILL.md file at ' + path);
      return { kind: 'Skill' as const, path, skill: parseAgentSkill(pkg.read(path), name, path) };
    case 'Mcp': {
      const parsed = parseAgentPluginMcp(pkg.read(path));
      const server = parsed.servers.find((s) => s.name === name);
      if (!server) throw Error(path + ': missing or invalid MCP service ' + name);
      const unavailable = unavailableMcpPath(server, pkg.assets, pkg.dirs);
      if (unavailable) throw Error(path + ': missing MCP asset ' + unavailable.path);
      return { kind: 'Mcp' as const, path, server };
    }
  }
}

/** Resolve immutable, package-local assets and compose real Cordis entries. No module is executed. */
export function assembleManifestPackage(
  files: readonly ManifestFile[],
  options: {
    baseEntries?: readonly EntryOptions[];
    directories?: readonly string[];
  } = {}
) {
  const pkg = inventory(files, options.directories ?? []);
  const text = pkg.text('keeco.yaml');
  const manifest = parseManifest(text);
  const root = manifest.resources.get(manifest.root)!;
  if (root.spec.targets?.dsh && !pkg.assets.has(root.spec.targets.dsh.path + '/package.json'))
    throw Error('DSH target package.json is missing: ' + root.spec.targets.dsh.path);
  const patches: PatchOptions[] = [];
  const entriesByOwner = new Map<string, Set<string>>();
  const inserted = new Set<string>();
  const parts = new Map<
    string,
    {
      resource: ManifestResource;
      display: ReturnType<typeof manifestResourceDisplay>;
      owner: string | null;
      uses: ReturnType<typeof usesOf>;
      asset: ReturnType<typeof resourceAsset>;
    }
  >();
  function append(key: string, rows: PatchOptions[]) {
    const ids = entriesByOwner.get(key) ?? new Set<string>();
    const collect = (entries: EntryOptions[]) => {
      for (const entry of entries) {
        if (!entry.id || inserted.has(entry.id))
          throw Error('Missing or duplicate Cordis entry id: ' + entry.id);
        ids.add(entry.id);
        inserted.add(entry.id);
        if (entry.group && Array.isArray(entry.config)) collect(entry.config);
      }
    };
    for (const row of rows) {
      if (row.insert) collect(row.insert);
    }
    entriesByOwner.set(key, ids);
    patches.push(...rows);
  }
  // Look up by identity first. Ownership determines composition, independent of YAML document order.
  const keys = [manifest.root];
  for (let i = 0; i < keys.length; i++) keys.push(...membersOf(manifest.resources.get(keys[i]!)!));
  const external = pkg.assets.has('package.json')
    ? (parsePluginPackageMetadata(pkg.json('package.json')).runtime?.bundle?.patch ?? [])
    : [];
  const inline = keys.some(
    (key) => Object.keys(manifest.resources.get(key)!.spec.patches ?? {}).length
  );
  const compiledInline = inline && external.length === 1 && external[0] === generatedManifestPatch;
  if (inline && external.length && !compiledInline)
    throw Error('Choose one Cordis patch source: keeco.yaml or package.json');
  let externalDeclaration: ReturnType<typeof parseBundlePatch>['declaration'];
  let compiledRows: PatchOptions[] | undefined;
  for (const path of external) {
    const { patches: rows, declaration } = parseBundlePatch(pkg.text(path), path, false);
    if (declaration && externalDeclaration) throw Error('Duplicate external Bundle declaration');
    externalDeclaration ??= declaration;
    if (compiledInline) {
      if (!declaration) throw Error('Missing generated Bundle declaration');
      compiledRows = rows;
    } else append(manifest.root, rows);
  }
  for (const key of keys) {
    const resource = manifest.resources.get(key)!;
    try {
      const icon = parseResourceIcon(resource.metadata.icon);
      if (icon && 'path' in icon && !pkg.assets.has(icon.path))
        throw Error('metadata.icon: missing package file ' + icon.path);
      const asset = resourceAsset(resource, pkg);
      parts.set(key, {
        resource,
        display: manifestResourceDisplay(resource.metadata),
        asset,
        owner: manifest.owners.get(key) ?? null,
        uses: usesOf(resource)
      });
      if (resource.kind === 'Plugin') {
        const rows = manifestPatchRows(resource);
        if (rows.length) append(key, parseBundlePatch(JSON.stringify(rows), key, false).patches);
      }
    } catch (cause) {
      throw Error(key + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
    }
  }
  // A distributed bundle carries the compiler output alongside its authoring manifest.
  if (compiledRows && canonicalPluginContract(compiledRows) !== canonicalPluginContract(patches))
    throw Error('Generated Cordis patch differs from keeco.yaml');
  const entries = applyEntryPatches(
    structuredClone([...(options.baseEntries ?? [])]),
    patches,
    (format, ...args) => {
      let i = 0;
      throw Error(format.replace(/%C/g, () => String(args[i++])));
    }
  );
  const effective = new Set<string>();
  const index = (list: EntryOptions[]) => {
    for (const entry of list) {
      if (effective.has(entry.id)) throw Error('Duplicate effective Cordis entry: ' + entry.id);
      effective.add(entry.id);
      if (entry.group && Array.isArray(entry.config)) index(entry.config);
    }
  };
  index(entries);
  for (const [key, { asset }] of parts)
    if (asset.kind === 'Plugin')
      for (const cap of asset.contract.capabilities) {
        if (
          typeof cap.entry !== 'string' ||
          !effective.has(cap.entry) ||
          !entriesByOwner.get(key)?.has(cap.entry)
        )
          throw Error(key + '.operations.' + cap.id + ': unknown owned Cordis entry ' + cap.entry);
      }
  return {
    root: manifest.root,
    resource: root,
    parts,
    entries,
    patches,
    externalDeclaration,
    manifestDigest: contentDigest(pkg.read('keeco.yaml'))
  };
}
export type ManifestAssembly = ReturnType<typeof assembleManifestPackage>;

export type ManifestBinding = { target: string } & Partial<Omit<ManifestProvider, 'members'>>;

export function bindManifestDependencies(
  assembly: ManifestAssembly,
  providers: ReadonlyMap<string, ManifestProvider>
) {
  const selected = new Map<string, ManifestProvider>();
  for (const [alias, required] of Object.entries(assembly.resource.spec.dependencies ?? {})) {
    const provider = providers.get(alias);
    if (
      !provider ||
      provider.packageKey !== required.package ||
      !semver.satisfies(provider.version, required.version) ||
      !entityIdSchema.safeParse(provider.installationId).success ||
      !/^sha256:[a-f0-9]{64}$/.test(provider.revisionDigest)
    )
      throw Error(
        assembly.root +
          '.spec.dependencies.' +
          alias +
          ': unresolved ' +
          required.package +
          ' ' +
          required.version
      );
    selected.set(alias, provider);
  }
  const bindings = new Map<string, Map<string, ManifestBinding>>();
  for (const [key, part] of assembly.parts) {
    const uses = new Map<string, ManifestBinding>();
    for (const use of part.uses) {
      if (!use.dependency) {
        uses.set(use.alias, { target: use.target });
        continue;
      }
      const provider = selected.get(use.dependency)!;
      if (!provider.members.includes(use.target))
        throw Error(
          key +
            '.spec.uses.' +
            use.alias +
            ': ' +
            provider.packageKey +
            ' does not export ' +
            use.target
        );
      const { packageKey, installationId, revisionDigest, version } = provider;
      uses.set(use.alias, {
        target: use.target,
        packageKey,
        installationId,
        revisionDigest,
        version
      });
    }
    bindings.set(key, uses);
  }
  return bindings;
}
