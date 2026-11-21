import { isStandaloneMcpInstallation, type CustomMcpRegistration } from './custom-mcp-connector.js';
import type {
  McpRegistryEntry,
  DiscoveredMcpService,
  LocalMcpInventory,
  McpFramework,
  McpConfiguredPeer,
  McpClientInstallations
} from '@keeco/contracts';
import type { StandardActor, StandardPluginService } from '@keeco/plugin-platform';
import { standardPluginCatalogEntry } from './standard-plugin-catalog-entry.js';
import type { HostBundle } from './builtin-bundles.js';
import { isShippedLinkeeMemDigest } from './linkeemem-offer.js';
import {
  memoryManagement,
  type MemoryServerStatus,
  linkeeMemConnection
} from '@keeco/plugins/memory/public';
import { isLocalLinkeeMem, preferredLocalLinkeeMem } from './local-linkeemem.js';
import { ownedMemoryLibraryComponent } from './memory-library-tools.js';

export interface McpRegistrySources {
  listeners?: readonly DiscoveredMcpService[];
  discovery?: readonly DiscoveredMcpService[] | undefined;
  outbound?(actor: StandardActor): Promise<import('@keeco/contracts').McpOutboundCall[]>;
  local?(ownerId: string): Promise<LocalMcpInventory>;
  installations?(): Promise<McpClientInstallations>;
  framework?(framework: McpFramework): Promise<{ peers: McpConfiguredPeer[]; found: boolean }>;
  syncFramework?(
    ownerId: string,
    framework: McpFramework,
    register: (input: CustomMcpRegistration) => Promise<string | undefined>
  ): Promise<{ count: number }>;
  embedded?: () => Extract<McpRegistryEntry, { kind: 'embedded' }>[];
}

type Installation = Awaited<ReturnType<StandardPluginService['listInstallations']>>[number];
type Ready = {
  installationId: string;
  packageDigest: string;
  controlVersion: number;
  componentId: string;
};

export function connectedComponentIds(
  { installation, revision }: Installation,
  ready: readonly Ready[]
) {
  return ready
    .filter(
      (item) =>
        item.installationId === installation.id &&
        item.packageDigest === revision.digest &&
        item.controlVersion === installation.controlVersion
    )
    .map((item) => item.componentId);
}

export async function mcpRegistry(
  actor: StandardActor,
  options: {
    service: StandardPluginService;
    memoryServer?: { status(actor: StandardActor): Promise<MemoryServerStatus> };
    mcpRegistry?: McpRegistrySources;
    sharedMcpPackages?: readonly string[] | undefined;
    hostBundles?: readonly HostBundle[] | undefined;
    connectedMcp?(actor: StandardActor): Promise<readonly Ready[]>;
  }
): Promise<McpRegistryEntry[]> {
  const installations = (await options.service.listInstallations(actor)).filter(
    ({ installation }) => installation.observedState !== 'tombstoned'
  );
  const ready = installations.some(({ revision }) =>
    revision.components.some((c) => c.kind === 'mcp-server')
  )
    ? ((await options.connectedMcp?.(actor)) ?? [])
    : [];
  const entries: McpRegistryEntry[] = [];
  const installedUrls = new Set<string>();
  let memory: Extract<McpRegistryEntry, { kind: 'embedded' }> | undefined;
  const coreInstalled = installations.some(({ revision }) =>
    isShippedLinkeeMemDigest(revision.digest)
  );
  const memoryState = coreInstalled ? await options.memoryServer?.status(actor) : undefined;
  const clientOnly = !!memoryState?.endpoint && !!memoryState.installationId;
  const embedded = options.mcpRegistry?.embedded?.() ?? [];
  for (const row of installations) {
    const { installation, revision } = row;
    const components = revision.components.filter((c) => c.kind === 'mcp-server');
    const shares =
      options.sharedMcpPackages?.includes(revision.packageKey) &&
      options.hostBundles?.some(
        ({ supply }) =>
          supply.packageKey === revision.packageKey && supply.digest === revision.digest
      );
    if (!components.length && !shares) continue;
    const display = standardPluginCatalogEntry(revision, options.hostBundles ?? []);
    const name =
      typeof display.name === 'string'
        ? display.name
        : {
            'zh-CN': display.name['zh-CN'] ?? revision.packageKey,
            en: display.name.en ?? revision.packageKey
          };
    const reference = {
      ...(display.icon ? { icon: display.icon } : {}),
      installationId: installation.id,
      packageKey: revision.packageKey,
      packageSource: {
        digest: revision.digest,
        version: revision.originalVersion,
        ...(display.publisher ? { publisher: display.publisher } : {})
      }
    };
    if (shares) entries.push({ ...reference, kind: 'publication', role: 'server', name });
    const connected = connectedComponentIds(row, ready);
    const library = ownedMemoryLibraryComponent(actor, row);
    for (const component of components) {
      const config = component.descriptor.config;
      let serverOrigin: string | undefined;
      let detectedUrl: string | undefined;
      if (
        config &&
        typeof config === 'object' &&
        'type' in config &&
        config.type === 'streamable-http' &&
        'url' in config &&
        typeof config.url === 'string' &&
        URL.canParse(config.url)
      ) {
        const endpoint = new URL(config.url);
        installedUrls.add(endpoint.href);
        serverOrigin = endpoint.origin;
        detectedUrl = options.mcpRegistry?.listeners?.find(
          (listener) => listener.url === endpoint.href
        )?.url;
      }
      const shipped =
        isShippedLinkeeMemDigest(revision.digest) &&
        component.id === 'mcp:' + linkeeMemConnection.serverName;
      const core =
        clientOnly &&
        installation.id === memoryState.installationId &&
        component.id === library?.id;
      const item = display.components.find((c) => c.id === component.id);
      const icon = (item && 'icon' in item && item.icon) || display.icon;
      if (shipped) {
        if (!library) continue;
        if (!clientOnly) {
          memory = {
            ...(embedded.find((entry) => entry.serviceKey === memoryManagement.key) ?? {
              kind: 'embedded',
              role: 'server-and-client',
              serviceKey: memoryManagement.key,
              name: 'LinkeeMem',
              tools: [],
              managementPath: '/market/plugins?plugin=linkeemem'
            }),
            ...(icon ? { icon } : {})
          };
        }
        if (!core) continue;
      }
      if (core && memoryState.endpoint) {
        installedUrls.add(memoryState.endpoint);
        serverOrigin = new URL(memoryState.endpoint).origin;
        detectedUrl = options.mcpRegistry?.listeners?.find(
          (s) => s.url === memoryState.endpoint
        )?.url;
      }
      entries.push({
        ...reference,
        ...(icon ? { icon } : {}),
        kind: 'connection',
        role: 'client',
        componentId: component.id,
        ...(isStandaloneMcpInstallation(revision.packageKey, installation.idempotencyKey) && !core
          ? { standaloneMcp: true as const }
          : {}),
        ...(core ? { coreMemoryClient: true as const } : {}),
        ...(component.id === library?.id ? { memoryLibrary: true as const } : {}),
        name: core
          ? 'LinkeeMem'
          : /^custom-mcp-[a-f0-9]{40}$/.test(revision.packageKey)
            ? name
            : item && 'displayName' in item
              ? item.displayName
              : component.name,
        ...(item && 'displayName' in item
          ? {
              ...(Object.values(item.summary).some(Boolean) && { summary: item.summary }),
              ...(item.localizedTags && { localizedTags: item.localizedTags })
            }
          : {}),
        ...(detectedUrl ? { detectedUrl } : {}),
        ...(serverOrigin ? { serverOrigin } : {}),
        connected: connected.includes(component.id)
      });
    }
  }
  const localMemory = (options.mcpRegistry?.listeners ?? []).filter(isLocalLinkeeMem);
  const detectedMemory = !coreInstalled ? preferredLocalLinkeeMem(localMemory) : undefined;
  for (const source of options.mcpRegistry?.discovery ?? []) {
    if (localMemory.some((item) => item.url === source.url)) continue;
    if (installedUrls.has(new URL(source.url).href)) continue;
    installedUrls.add(new URL(source.url).href);
    entries.push({ kind: 'discovered', role: 'client', name: source.name, url: source.url });
  }
  if (detectedMemory && !installedUrls.has(detectedMemory.url))
    entries.push({
      ...detectedMemory,
      name: 'LinkeeMem',
      kind: 'discovered',
      role: 'client',
      managedByMemory: true
    });
  entries.push(
    ...embedded.filter(
      (entry) =>
        entry.serviceKey !== memoryManagement.key || (!memory && !clientOnly && !detectedMemory)
    )
  );
  if (memory) entries.push(memory);
  return entries;
}
