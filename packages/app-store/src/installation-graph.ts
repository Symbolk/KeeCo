import type {
  AppStoreConfigurationGraph,
  AppStoreConfigurationGraphInput,
  AppStoreItem,
  AppStorePlan,
  AppStorePlanInput,
  AppStoreSettings
} from '@keeco/contracts';
import { AppStoreError } from './catalog.js';
import { appStoreRequiredVersions, appStoreStringListSchema } from '@keeco/contracts';

export type InstallationGraphNode = AppStorePlan['graph'][number];

/** Storage-independent graph/configuration rules; loaders enforce visibility/publication. */
export async function resolveInstallationGraph(
  input: AppStorePlanInput,
  load: (itemId: string, versionId: string) => Promise<InstallationGraphNode>
): Promise<InstallationGraphNode[]> {
  const supplied = new Map<string, AppStoreSettings>();
  for (const entry of input.configuration) {
    if (supplied.has(entry.itemId)) throw new AppStoreError('app_store_configuration_invalid');
    supplied.set(entry.itemId, entry.values);
  }
  const graph = await resolveDeclarations(input, load, (node) => {
    node.settings = supplied.get(node.itemId) ?? {};
    validateInstallationConfiguration(node);
  });
  const visited = new Set(graph.map((node) => node.itemId));
  for (const itemId of supplied.keys())
    if (!visited.has(itemId)) throw new AppStoreError('app_store_configuration_invalid');
  return graph;
}

export type InstallationDeclaration = Omit<InstallationGraphNode, 'settings'> &
  Pick<AppStoreItem, 'name' | 'kind'>;

/** Both previews and plans use the same traversal and the caller's authoritative version loader. */
export async function resolveConfigurationGraph(
  input: AppStoreConfigurationGraphInput,
  load: (itemId: string, versionId: string) => Promise<InstallationDeclaration>
): Promise<AppStoreConfigurationGraph> {
  const nodes = await resolveDeclarations(input, load);
  return {
    ...input,
    graph: nodes.map((node) => ({
      itemId: node.itemId,
      versionId: node.versionId,
      artifactDigest: node.artifactDigest,
      name: node.name,
      kind: node.kind,
      dependencies: appStoreRequiredVersions(node.manifest),
      configuration: node.manifest.configuration ?? []
    }))
  };
}

/** Preserve the persisted plan graph shape; display metadata is not part of its digest. */
export function installationPlanNode(node: InstallationDeclaration): InstallationGraphNode {
  return {
    itemId: node.itemId,
    versionId: node.versionId,
    artifactDigest: node.artifactDigest,
    manifest: node.manifest,
    settings: {}
  };
}

async function resolveDeclarations<T extends Omit<InstallationGraphNode, 'settings'>>(
  input: AppStoreConfigurationGraphInput,
  load: (itemId: string, versionId: string) => Promise<T>,
  configure?: (node: T) => void
): Promise<T[]> {
  const graph: T[] = [],
    visited = new Map<string, string>(),
    active = new Set<string>();
  const visit = async (itemId: string, versionId: string): Promise<void> => {
    if (active.has(itemId)) throw new AppStoreError('app_store_dependency_invalid');
    const previous = visited.get(itemId);
    if (previous !== undefined) {
      if (previous !== versionId) throw new AppStoreError('app_store_dependency_invalid');
      return;
    }
    if (graph.length >= 128) throw new AppStoreError('app_store_dependency_invalid');
    const node = await load(itemId, versionId);
    if (!node.manifest.hosts.includes(input.host))
      throw new AppStoreError('app_store_host_unsupported');
    const fields = node.manifest.configuration ?? [];
    if (new Set(fields.map((field) => field.key)).size !== fields.length)
      throw new AppStoreError('app_store_configuration_invalid');
    configure?.(node);
    visited.set(itemId, versionId);
    active.add(itemId);
    graph.push(node);
    for (const dep of appStoreRequiredVersions(node.manifest))
      await visit(dep.itemId, dep.versionId);
    active.delete(itemId);
  };
  await visit(input.itemId, input.versionId);
  return graph;
}

export function validateInstallationConfiguration(node: InstallationGraphNode): void {
  const fields = new Map((node.manifest.configuration ?? []).map((field) => [field.key, field]));
  if (fields.size !== (node.manifest.configuration ?? []).length)
    throw new AppStoreError('app_store_configuration_invalid');
  for (const field of fields.values())
    if (field.required && !Object.hasOwn(node.settings, field.key))
      throw new AppStoreError('app_store_configuration_invalid');
  for (const [key, value] of Object.entries(node.settings)) {
    const field = fields.get(key);
    if (
      !field ||
      (field.kind === 'secret-reference'
        ? typeof value !== 'object' ||
          value === null ||
          Array.isArray(value) ||
          !('secretRef' in value)
        : field.kind === 'string-list'
          ? !appStoreStringListSchema.safeParse(value).success
          : typeof value !== field.kind)
    )
      throw new AppStoreError('app_store_configuration_invalid');
  }
}
